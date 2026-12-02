// Web Worker du moteur : charge chaque dictionnaire une fois, puis valide les coups et cherche les meilleurs
// sans figer l'écran. Chaque requête dit sa langue : dictionnaire et valeurs des lettres la suivent.

import { analyserCoup, type Analyse, type Coup, type Pose } from '../jeu/coup'
import { Dawg } from '../jeu/dawg'
import { genererCoups } from '../jeu/generateur'
import { decider, type ContexteIA, type Decision } from '../jeu/ia'
import { choisirLangue, type Langue } from '../jeu/lettres'
import type { Plateau } from '../jeu/plateau'

export type Requete = { langue: Langue } & (
  | { type: 'charger'; url: string }
  | { type: 'analyser'; plateau: Plateau; poses: Pose[] }
  | { type: 'generer'; plateau: Plateau; tirage: string[]; limite?: number }
  | { type: 'contient'; mots: string[] }
  | { type: 'ia'; contexte: ContexteIA }
)

export type Reponse =
  | { type: 'charge'; nbMots: number; nom: string }
  | { type: 'analyse'; analyse: Analyse }
  | { type: 'coups'; coups: Coup[]; total: number; duree: number; scrabble?: Coup }
  | { type: 'contient'; resultats: boolean[] }
  | { type: 'decision'; decision: Decision }

const chargements = new Map<Langue, Promise<Dawg>>()

async function charger(langue: Langue, url: string): Promise<Dawg> {
  let chargement = chargements.get(langue)
  if (!chargement) {
    chargement = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`Dictionnaire introuvable (${r.status})`)
      return Dawg.depuisFichier(await r.arrayBuffer())
    })
    chargements.set(langue, chargement)
  }
  try {
    return await chargement
  } catch (e) {
    chargements.delete(langue)
    throw e
  }
}

const portee = self as unknown as DedicatedWorkerGlobalScope

portee.onmessage = async (e: MessageEvent<{ id: number; requete: Requete }>) => {
  const { id, requete } = e.data
  try {
    let reponse: Reponse
    if (requete.type === 'charger') {
      const d = await charger(requete.langue, requete.url)
      reponse = { type: 'charge', nbMots: d.nbMots, nom: d.nom }
    } else {
      const chargement = chargements.get(requete.langue)
      if (!chargement) throw new Error('Dictionnaire non chargé')
      const d = await chargement
      // Après l'attente : une autre requête a pu changer la langue entre-temps.
      choisirLangue(requete.langue)
      if (requete.type === 'analyser') reponse = { type: 'analyse', analyse: analyserCoup(requete.plateau, requete.poses, d) }
      else if (requete.type === 'contient') reponse = { type: 'contient', resultats: requete.mots.map((m) => d.contient(m)) }
      else if (requete.type === 'ia') reponse = { type: 'decision', decision: decider(d, requete.contexte) }
      else {
        const debut = performance.now()
        const tous = genererCoups(d, requete.plateau, requete.tirage)
        reponse = {
          type: 'coups',
          coups: requete.limite ? tous.slice(0, requete.limite) : tous,
          total: tous.length,
          // Le meilleur coup qui pose les 7 lettres, même hors des premiers (pour les « Scrabbles loupés » de l'analyse).
          scrabble: tous.find((c) => c.poses.length === 7),
          duree: performance.now() - debut,
        }
      }
    }
    portee.postMessage({ id, reponse })
  } catch (err) {
    portee.postMessage({ id, erreur: err instanceof Error ? err.message : String(err) })
  }
}
