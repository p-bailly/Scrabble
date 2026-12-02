// Accès au Web Worker du moteur depuis l'interface : chaque appel renvoie une promesse.

import type { Analyse, Coup, Pose } from '../jeu/coup'
import type { ContexteIA, Decision } from '../jeu/ia'
import { langueActive, type Langue } from '../jeu/lettres'
import type { Plateau } from '../jeu/plateau'
import type { Reponse, Requete } from './worker'

type EnAttente = { resoudre: (r: Reponse) => void; rejeter: (e: Error) => void }

let worker: Worker | null = null
let compteur = 0
const attente = new Map<number, EnAttente>()

function lancer(): Worker {
  if (worker) return worker
  worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<{ id: number; reponse?: Reponse; erreur?: string }>) => {
    const a = attente.get(e.data.id)
    if (!a) return
    attente.delete(e.data.id)
    if (e.data.erreur) a.rejeter(new Error(e.data.erreur))
    else a.resoudre(e.data.reponse!)
  }
  return worker
}

function envoyer(requete: Requete): Promise<Reponse> {
  const w = lancer()
  const id = ++compteur
  return new Promise((resoudre, rejeter) => {
    attente.set(id, { resoudre, rejeter })
    w.postMessage({ id, requete })
  })
}

/** Fichier du dictionnaire de chaque langue. */
const FICHIER_DICO: Record<Langue, string> = { fr: 'dico/mots.dawg', en: 'dico/en.dawg' }

/** Adresse d'un dictionnaire, relative à la page (marche à la racine comme dans un sous-dossier). */
export const urlDico = (langue: Langue) => new URL(FICHIER_DICO[langue], document.baseURI).href

const charges = new Map<Langue, Promise<{ nbMots: number; nom: string }>>()

/**
 * Charge le dictionnaire d'une langue (une seule fois). Les autres fonctions travaillent dans la langue active
 * (`choisirLangue`, celle de la partie affichée) : le Worker y règle aussi les valeurs des lettres.
 */
export function chargerDico(langue: Langue = langueActive()): Promise<{ nbMots: number; nom: string }> {
  let charge = charges.get(langue)
  if (!charge) {
    charge = envoyer({ type: 'charger', langue, url: urlDico(langue) }).then((r) => {
      if (r.type !== 'charge') throw new Error('Réponse inattendue')
      return { nbMots: r.nbMots, nom: r.nom }
    })
    charges.set(langue, charge)
    charge.catch(() => charges.delete(langue))
  }
  return charge
}

export async function analyser(plateau: Plateau, poses: Pose[]): Promise<Analyse> {
  const langue = langueActive()
  await chargerDico(langue)
  const r = await envoyer({ type: 'analyser', plateau, poses, langue })
  if (r.type !== 'analyse') throw new Error('Réponse inattendue')
  return r.analyse
}

export async function chercherCoups(plateau: Plateau, tirage: string[], limite?: number): Promise<{ coups: Coup[]; total: number; duree: number; scrabble?: Coup }> {
  const langue = langueActive()
  await chargerDico(langue)
  const r = await envoyer({ type: 'generer', plateau, tirage, limite, langue })
  if (r.type !== 'coups') throw new Error('Réponse inattendue')
  return { coups: r.coups, total: r.total, duree: r.duree, scrabble: r.scrabble }
}

export async function motsConnus(mots: string[]): Promise<boolean[]> {
  const langue = langueActive()
  await chargerDico(langue)
  const r = await envoyer({ type: 'contient', mots, langue })
  if (r.type !== 'contient') throw new Error('Réponse inattendue')
  return r.resultats
}

/** Coup de l'IA : le Web Worker génère tous les coups légaux et choisit selon le niveau. */
export async function decisionIA(contexte: ContexteIA): Promise<Decision> {
  const langue = langueActive()
  await chargerDico(langue)
  const r = await envoyer({ type: 'ia', contexte, langue })
  if (r.type !== 'decision') throw new Error('Réponse inattendue')
  return r.decision
}
