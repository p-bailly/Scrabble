// Statistiques des mots joués dans les parties à deux (onglet Stats, « Les mots ») : un bilan par joueur, moi et chacun
// de mes adversaires, calculé sur les coups des parties terminées que nous avons jouées ensemble. Calcul pur (ni React
// ni réseau) : `MotsJoueurs.tsx` lit les coups dans Firestore et appelle `statsMots`.

import type { Langue } from '../jeu/lettres'
import { BONUS, NB_CASES } from '../jeu/plateau'
import type { CoupMulti } from './donnees'

/** Une partie terminée et ses coups, tels que les statistiques les lisent. */
export interface PartieMots {
  code: string
  /** Fin de la partie (ms). */
  date: number
  pseudos: Record<string, string>
  langue?: Langue
  /** `date` : moment du coup (ms), absent s'il est inconnu (la date de la partie le remplace). */
  coups: (CoupMulti & { date?: number })[]
}

/** Un coup retenu pour un record, un scrabble ou le meilleur coup du mois. */
export interface CoupRetenu {
  /** Mot principal, jokers en minuscules. */
  mot: string
  points: number
  /** Tous les mots formés. */
  mots: string[]
  nbPoses: number
  code: string
  date: number
  /** Pseudo de l'autre joueur de la partie. */
  contre: string
  langue: Langue
}

export interface LettreChere {
  lettre: string
  /** Jetons de cette lettre posés (jokers exclus). */
  fois: number
  /** Dont posés sur une case « lettre compte triple ». */
  surLT: number
  /** Points moyens des coups qui l'ont posée. */
  pointsMoyens: number
}

export interface StatsMots {
  uid: string
  pseudo: string
  /** Parties comptées (avec au moins un coup de ce joueur). */
  parties: number
  /** Coups où un mot a été posé. */
  mots: number
  /** Mots principaux différents. */
  differents: number
  /** Points moyens d'un coup où un mot a été posé (0 sans mot). */
  pointsParCoup: number
  /** Scrabbles (7 lettres posées d'un coup), le plus récent en premier. */
  scrabbles: CoupRetenu[]
  /** Le plus de scrabbles dans une même partie. */
  scrabblesMaxPartie: number
  record: CoupRetenu | null
  plusBeauScrabble: CoupRetenu | null
  plusLong: CoupRetenu | null
  /** Le coup qui a formé le plus de mots (au moins deux). */
  plusDeMots: CoupRetenu | null
  /** Meilleur coup des 30 derniers jours. */
  duMois: CoupRetenu | null
  /** Mots joués au moins deux fois, les plus fréquents d'abord (10 au plus). */
  fetiches: { mot: string; fois: number }[]
  /** Nombre de mots principaux de 2, 3… 15 lettres (indice 0 : 2 lettres). */
  longueurs: number[]
  lettresCheres: LettreChere[]
  jokers: { nombre: number; pointsMoyens: number; lettre: string | null }
  /** Lettres posées sur chaque case du plateau. */
  cases: number[]
}

/** Lettres qui valent 8 points ou plus en français, suivies dans « Lettres chères ». */
export const LETTRES_CHERES = ['J', 'K', 'Q', 'W', 'X', 'Y', 'Z']

const TRENTE_JOURS = 30 * 24 * 3600 * 1000
const estJokerPose = (l: string) => l >= 'a' && l <= 'z'
const longueur = (c: CoupRetenu) => c.mot.length
/** `a` bat-il `b` selon `cle`, puis les points, puis le plus ancien (premier réalisé, premier gardé) ? */
const meilleur = (a: CoupRetenu, b: CoupRetenu | null, cle: (c: CoupRetenu) => number) =>
  !b || cle(a) > cle(b) || (cle(a) === cle(b) && (a.points > b.points || (a.points === b.points && a.date < b.date)))

/**
 * Bilan des mots de chaque joueur : moi d'abord, puis mes adversaires (le plus de mots posés d'abord). Mes chiffres
 * portent sur toutes mes parties, ceux d'un adversaire sur nos parties ensemble. Le pseudo est celui de la partie la
 * plus récente.
 */
export function statsMots(parties: readonly PartieMots[], moi: string, maintenant = Date.now()): StatsMots[] {
  const recentes = [...parties].sort((a, b) => b.date - a.date)
  const parJoueur = new Map<string, Accumulateur>()
  for (const p of recentes) {
    const joueurs = Object.keys(p.pseudos)
    for (const c of p.coups) {
      if (c.type !== 'mot' || !c.poses?.length || !c.mot) continue
      const a = parJoueur.get(c.uid) ?? nouvelAccumulateur(c.uid, p.pseudos[c.uid] ?? '?')
      parJoueur.set(c.uid, a)
      const autre = joueurs.find((j) => j !== c.uid)
      ajouter(a, p, c, autre ? (p.pseudos[autre] ?? '?') : '?', maintenant)
    }
  }
  const stats = [...parJoueur.values()].map(terminer)
  return stats.sort((a, b) => Number(b.uid === moi) - Number(a.uid === moi) || b.mots - a.mots || a.pseudo.localeCompare(b.pseudo))
}

interface Accumulateur {
  uid: string
  pseudo: string
  parties: Set<string>
  scrabblesParPartie: Map<string, number>
  points: number
  coups: CoupRetenu[]
  frequences: Map<string, number>
  longueurs: number[]
  cheres: Map<string, { fois: number; surLT: number; points: number; coups: number }>
  jokers: { nombre: number; points: number; coups: number; lettres: Map<string, number> }
  cases: number[]
  duMois: CoupRetenu | null
}

function nouvelAccumulateur(uid: string, pseudo: string): Accumulateur {
  return {
    uid,
    pseudo,
    parties: new Set(),
    scrabblesParPartie: new Map(),
    points: 0,
    coups: [],
    frequences: new Map(),
    longueurs: new Array(14).fill(0),
    cheres: new Map(),
    jokers: { nombre: 0, points: 0, coups: 0, lettres: new Map() },
    cases: new Array(NB_CASES).fill(0),
    duMois: null,
  }
}

function ajouter(a: Accumulateur, p: PartieMots, c: CoupMulti & { date?: number }, contre: string, maintenant: number) {
  const poses = c.poses ?? []
  const mot = c.mot ?? ''
  const retenu: CoupRetenu = {
    mot,
    points: c.points,
    mots: c.mots?.length ? c.mots : [mot],
    nbPoses: poses.length,
    code: p.code,
    date: c.date ?? p.date,
    contre,
    langue: p.langue ?? 'fr',
  }
  a.parties.add(p.code)
  a.points += c.points
  a.coups.push(retenu)
  if (poses.length === 7) a.scrabblesParPartie.set(p.code, (a.scrabblesParPartie.get(p.code) ?? 0) + 1)
  const cle = mot.toUpperCase()
  a.frequences.set(cle, (a.frequences.get(cle) ?? 0) + 1)
  if (cle.length >= 2 && cle.length <= 15) a.longueurs[cle.length - 2]++
  if (maintenant - retenu.date <= TRENTE_JOURS && meilleur(retenu, a.duMois, (x) => x.points)) a.duMois = retenu

  const cheresDuCoup = new Set<string>()
  let joker = false
  for (const { pos, lettre } of poses) {
    a.cases[pos]++
    if (estJokerPose(lettre)) {
      joker = true
      a.jokers.nombre++
      a.jokers.lettres.set(lettre.toUpperCase(), (a.jokers.lettres.get(lettre.toUpperCase()) ?? 0) + 1)
    } else if (LETTRES_CHERES.includes(lettre)) {
      const s = a.cheres.get(lettre) ?? { fois: 0, surLT: 0, points: 0, coups: 0 }
      s.fois++
      if (BONUS[pos] === 'LT') s.surLT++
      if (!cheresDuCoup.has(lettre)) {
        cheresDuCoup.add(lettre)
        s.points += c.points
        s.coups++
      }
      a.cheres.set(lettre, s)
    }
  }
  if (joker) {
    a.jokers.points += c.points
    a.jokers.coups++
  }
}

function terminer(a: Accumulateur): StatsMots {
  let record: CoupRetenu | null = null
  let plusLong: CoupRetenu | null = null
  let plusDeMots: CoupRetenu | null = null
  let plusBeauScrabble: CoupRetenu | null = null
  for (const c of a.coups) {
    if (meilleur(c, record, (x) => x.points)) record = c
    if (meilleur(c, plusLong, longueur)) plusLong = c
    if (c.mots.length >= 2 && meilleur(c, plusDeMots, (x) => x.mots.length)) plusDeMots = c
    if (c.nbPoses === 7 && meilleur(c, plusBeauScrabble, (x) => x.points)) plusBeauScrabble = c
  }
  const fetiches = [...a.frequences]
    .filter(([, n]) => n >= 2)
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .slice(0, 10)
    .map(([mot, fois]) => ({ mot, fois }))
  const lettreJoker = [...a.jokers.lettres].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))[0]?.[0] ?? null
  return {
    uid: a.uid,
    pseudo: a.pseudo,
    parties: a.parties.size,
    mots: a.coups.length,
    differents: a.frequences.size,
    pointsParCoup: a.coups.length ? a.points / a.coups.length : 0,
    scrabbles: a.coups.filter((c) => c.nbPoses === 7).sort((x, y) => y.date - x.date),
    scrabblesMaxPartie: Math.max(0, ...a.scrabblesParPartie.values()),
    record,
    plusBeauScrabble,
    plusLong,
    plusDeMots,
    duMois: a.duMois,
    fetiches,
    longueurs: a.longueurs,
    lettresCheres: LETTRES_CHERES.filter((l) => a.cheres.has(l)).map((l) => {
      const s = a.cheres.get(l)!
      return { lettre: l, fois: s.fois, surLT: s.surLT, pointsMoyens: s.points / s.coups }
    }),
    jokers: { nombre: a.jokers.nombre, pointsMoyens: a.jokers.coups ? a.jokers.points / a.jokers.coups : 0, lettre: lettreJoker },
    cases: a.cases,
  }
}
