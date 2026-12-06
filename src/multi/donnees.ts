// Parties à deux stockées dans Firestore.
//
//   joueurs/{uid}                      { pseudo, visible, recherche, verrouille, icone } ; `recherche` (le pseudo simplifié)
//                                      n'est écrit que si le joueur accepte d'être trouvé : c'est ce qu'interroge la
//                                      recherche de joueurs ; `verrouille` : pseudo imposé par l'administrateur, que le
//                                      joueur garde ; `icone` : identifiant de son icône (icones.ts)
//   parties/{code}                     état public de la partie (plateau, sac, scores, à qui le tour, qui a commencé…) ;
//                                      `invites` est le joueur invité directement (il y voit l'invitation), `refus` ceux
//                                      qui ont dit non

//   parties/{code}/chevalets/{uid}     les lettres d'un joueur, lisibles par lui seul
//   parties/{code}/coups/{n}           historique des coups (mot, position, points)
//
// Toutes les écritures d'un coup partent dans un même lot (writeBatch) : hors ligne, le lot est mis en file par
// Firestore et envoyé au retour du réseau. Le contenu du sac est lisible par les deux joueurs : sans serveur, la
// triche reste possible, ce qui est accepté pour un usage entre amis.

import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteField,
  doc,
  getDoc,
  getDocs,
  getDocsFromCache,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  updateDoc,
  where,
  writeBatch,
  deleteDoc,
  type Timestamp,
  type Unsubscribe,
} from 'firebase/firestore'
import { changer, finDePartie, lettresAdversaire, piocher } from '../jeu/classique'
import type { TourAnalysable } from '../jeu/analyse'
import { jetonsUtilises, jouer, lireReference, reference, retirerDuChevalet, type Analyse, type Pose } from '../jeu/coup'
import { tousLesJetons, type Langue } from '../jeu/lettres'
import { plateauDepuisTexte, plateauEnTexte, plateauVide } from '../jeu/plateau'
import { base, identifiant } from './firebase'
import { prevenir } from './prevenir'

export type Etat = 'attente' | 'encours' | 'finie'

export interface Dernier {
  uid: string
  type: 'mot' | 'change' | 'passe' | 'abandon'
  mot?: string
  points: number
}

export interface Partie {
  code: string
  createur: string
  joueurs: string[]
  pseudos: Record<string, string>
  etat: Etat
  tour: string | null
  plateau: string
  sac: string
  scores: Record<string, number>
  /** Passes de suite (six : fin de partie). */
  passes: number
  nbCoups: number
  dernier: Dernier | null
  fin: { ajustements: Record<string, number>; raison: 'chevalet-vide' | 'passes' | 'abandon'; gagnant: string | null } | null
  creeLe: Timestamp | null
  majLe: Timestamp | null
  /** Joueur invité directement (au plus un) tant que la partie attend son adversaire. Absent des parties anciennes. */
  invites?: string[]
  /** Joueurs qui ont refusé l'invitation. */
  refus?: string[]
  /**
   * Joueur qui joue le premier tour, choisi quand l'adversaire rejoint (`quiCommence`). Absent des parties d'avant
   * l'alternance, où le créateur commençait toujours : lire `premierJoueur`.
   */
  premier?: string
  /** Langue du dictionnaire et des jetons, fixée à la création ; absente : français. */
  langue?: Langue
  /** Écriture locale pas encore envoyée (hors ligne). */
  enAttente?: boolean
}

/** Fiche publique d'un joueur. */
export interface Joueur {
  pseudo: string
  /** Peut-on le trouver en tapant son nom pour l'inviter ? */
  visible: boolean
  /** Clé de recherche enregistrée (absente si le joueur n'est pas visible, ou si la fiche date d'avant les invitations). */
  recherche?: string
  /**
   * Pseudo imposé par l'administrateur (champ posé dans la console Firebase, voir CLAUDE.md, « Firebase (parties à
   * deux) ») : le joueur ne peut plus en changer.
   */
  verrouille: boolean
  /** Icône choisie dans les Réglages (identifiant de `ICONES`), absente : l'initiale du pseudo. */
  icone?: string
}

/** Ce que le joueur écrit dans sa fiche (la clé de recherche s'en déduit). */
export type FicheJoueur = Pick<Joueur, 'pseudo' | 'visible'> & Partial<Pick<Joueur, 'verrouille' | 'icone'>>

/** Un joueur trouvé, qu'on peut inviter. */
export interface JoueurTrouve {
  uid: string
  pseudo: string
  /** Lue avec la fiche (liste des joueurs) ; absente pour un adversaire repris d'une partie. */
  icone?: string
}

export interface CoupMulti {
  n: number
  uid: string
  type: 'mot' | 'change' | 'passe'
  poses?: Pose[]
  mot?: string
  ref?: string
  mots?: string[]
  points: number
  nbChanges?: number
  /**
   * Chevalet de celui qui joue, avant son coup (analyse de fin de partie). L'adversaire pouvait déjà le déduire du sac.
   * Absent des coups joués avant l'analyse.
   */
  chevalet?: string
}

const ALPHABET_CODE = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function nouveauCode(): string {
  let s = ''
  for (let i = 0; i < 6; i++) s += ALPHABET_CODE[Math.floor(Math.random() * ALPHABET_CODE.length)]
  return s
}

export const normaliserCode = (c: string) => c.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')

export const autre = (p: Partie, uid: string) => p.joueurs.find((j) => j !== uid) ?? null

/** Qui joue (ou a joué) le premier tour d'une partie commencée. */
export const premierJoueur = (p: Partie) => p.premier ?? p.createur

/**
 * Le créateur joue son premier coup sans attendre son invité : il a invité un joueur de l'appli et l'alternance le
 * désigne pour commencer (`inviter` lui a donné le tour). La partie reste en attente jusqu'à l'arrivée de l'invité, qui
 * jouera le coup suivant.
 */
export const premierCoupAvantArrivee = (p: Partie, uid: string): boolean =>
  p.etat === 'attente' && p.createur === uid && p.tour === uid && p.nbCoups === 0 && (p.invites?.length ?? 0) > 0

/** Est-ce à moi de jouer : dans une partie commencée, ou pour un premier coup avant l'arrivée de l'invité ? */
export const aMoiDeJouer = (p: Partie, uid: string): boolean => (p.etat === 'encours' && p.tour === uid) || premierCoupAvantArrivee(p, uid)

/**
 * Qui commence une partie entre `createur` et `adversaire` : on alterne, c'est celui qui n'a pas commencé leur partie
 * précédente (la dernière créée parmi celles qui ont commencé) ; leur toute première, c'est le créateur. `parties` : les
 * parties de l'un des deux, `code` : celle qui va commencer (écartée).
 */
export function quiCommence(parties: readonly Partie[], createur: string, adversaire: string, code?: string): string {
  const date = (p: Partie) => p.creeLe?.toMillis?.() ?? Date.now()
  let precedente: Partie | null = null
  for (const p of parties) {
    if (p.code === code || p.etat === 'attente' || !p.joueurs.includes(createur) || !p.joueurs.includes(adversaire)) continue
    if (!precedente || date(p) > date(precedente)) precedente = p
  }
  return precedente && premierJoueur(precedente) === createur ? adversaire : createur
}

/** Message lisible pour une erreur Firestore (hors ligne, règles de sécurité pas à jour…). */
export function messageErreur(e: unknown): string {
  const code = (e as { code?: string })?.code
  if (code === 'permission-denied')
    return 'Refusé par le serveur. Si cela dure, les règles Firestore du projet ne sont peut-être pas à jour (voir CLAUDE.md, « Firebase »).'
  if (code === 'unavailable') return 'Pas de connexion à Internet.'
  return e instanceof Error ? e.message : String(e)
}

/** Clé de recherche d'un pseudo : sans accents, majuscules ni ponctuation (« Jean Luc » et « jean-luc » se valent). */
export const cleRecherche = identifiant

/** Une recherche de joueur commence à deux caractères (un seul rendrait presque tout le monde). */
export const MIN_RECHERCHE = 2

export async function lireJoueur(uid: string): Promise<Joueur | null> {
  const d = await getDoc(doc(base(), 'joueurs', uid))
  if (!d.exists()) return null
  const { pseudo, visible, recherche, verrouille, icone } = d.data()
  return {
    pseudo: pseudo as string,
    visible: visible !== false,
    recherche: recherche as string | undefined,
    verrouille: verrouille === true,
    icone: typeof icone === 'string' ? icone : undefined,
  }
}

/** Dit au joueur pourquoi il ne peut plus changer son pseudo. */
export const PSEUDO_VERROUILLE = 'Ce pseudo a été choisi par l’administrateur de l’appli : tu ne peux plus le changer.'

/**
 * Écrit la fiche du joueur. Visible, elle porte la clé de recherche : les autres peuvent l'inviter en tapant son nom.
 * setDoc remplace toute la fiche : on y repasse donc ce qu'elle a déjà (le verrou, que les règles Firestore exigent de
 * garder, et l'icône).
 */
export async function enregistrerJoueur(uid: string, { pseudo, visible, verrouille, icone }: FicheJoueur) {
  await setDoc(doc(base(), 'joueurs', uid), {
    pseudo,
    visible,
    ...(visible ? { recherche: cleRecherche(pseudo) } : {}),
    ...(verrouille ? { verrouille: true } : {}),
    ...(icone ? { icone } : {}),
  })
}

/** Change le pseudo en gardant le reste de la fiche (visible par défaut). */
export async function enregistrerPseudo(uid: string, pseudo: string) {
  const j = await lireJoueur(uid).catch(() => null)
  if (j?.verrouille && pseudo !== j.pseudo) throw new Error(PSEUDO_VERROUILLE)
  await enregistrerJoueur(uid, { ...j, pseudo, visible: j?.visible ?? true })
}

/**
 * Remet la fiche à jour si besoin : celles d'avant les invitations n'ont pas de clé de recherche, et l'administrateur a
 * pu changer le pseudo sans changer la clé.
 */
export async function synchroniserJoueur(uid: string): Promise<Joueur | null> {
  const j = await lireJoueur(uid)
  if (j?.visible && j.recherche !== cleRecherche(j.pseudo)) await enregistrerJoueur(uid, j)
  return j
}

/** Un joueur lu dans la liste des fiches, avec son icône s'il en a une. */
function joueurTrouve(uid: string, donnees: Record<string, unknown>): JoueurTrouve {
  const icone = typeof donnees.icone === 'string' ? donnees.icone : undefined
  return { uid, pseudo: donnees.pseudo as string, ...(icone ? { icone } : {}) }
}

/**
 * Joueurs dont le pseudo commence par ce texte (8 au plus, moi exclu). Ceux qui ne veulent pas être trouvés n'y sont
 * pas. Demande une connexion : hors ligne, le cache ne dirait que ce qu'il connaît déjà.
 */
export async function chercherJoueurs(texte: string, moi: string): Promise<JoueurTrouve[]> {
  const cle = cleRecherche(texte)
  if (cle.length < MIN_RECHERCHE) return []
  const s = await getDocs(
    query(collection(base(), 'joueurs'), where('recherche', '>=', cle), where('recherche', '<=', cle + ''), orderBy('recherche'), limit(10)),
  )
  if (s.metadata.fromCache) throw new Error('Pas de connexion : la recherche demande Internet.')
  return s.docs
    .filter((d) => d.id !== moi)
    .slice(0, 8)
    .map((d) => joueurTrouve(d.id, d.data()))
}

/**
 * Joueurs qu'on peut inviter (ceux qui acceptent d'être trouvés), par ordre alphabétique, moi exclu, `max` au plus ;
 * `complet` : il n'y en a pas d'autres. Lus par pages de 10, la taille que les règles Firestore autorisent par requête.
 */
export async function listerJoueurs(moi: string, max = 100): Promise<{ joueurs: JoueurTrouve[]; complet: boolean }> {
  const joueurs: JoueurTrouve[] = []
  let apres: Parameters<typeof startAfter>[0] | undefined
  for (let lus = 0; lus < max; lus += 10) {
    // La borne sur `recherche` est exigée par les règles Firestore (« Firebase (parties à deux) » dans CLAUDE.md) : seules les fiches qui en ont une se lisent.
    const parametres = [where('recherche', '>=', ''), orderBy('recherche'), ...(apres ? [startAfter(apres)] : []), limit(10)]
    const s = await getDocs(query(collection(base(), 'joueurs'), ...parametres))
    if (s.metadata.fromCache) throw new Error('Pas de connexion : la liste des joueurs demande Internet.')
    for (const d of s.docs) if (d.id !== moi) joueurs.push(joueurTrouve(d.id, d.data()))
    if (s.docs.length < 10) return { joueurs, complet: true }
    apres = s.docs[s.docs.length - 1]
  }
  return { joueurs, complet: false }
}

/** Liste à proposer pour inviter : les adversaires récents d'abord, puis les autres joueurs, chacun une fois. */
export function joueursAInviter(recents: readonly JoueurTrouve[], tous: readonly JoueurTrouve[]): JoueurTrouve[] {
  const vus = new Set(recents.map((j) => j.uid))
  return [...recents, ...tous.filter((j) => !vus.has(j.uid))]
}

/** Adversaires déjà rencontrés, du plus récent au plus ancien : on peut les réinviter d'un geste. */
export function adversairesRecents(parties: readonly Partie[], uid: string): JoueurTrouve[] {
  const date = (p: Partie) => p.majLe?.toMillis?.() ?? Date.now()
  const vus = new Map<string, JoueurTrouve>()
  for (const p of [...parties].sort((a, b) => date(b) - date(a))) {
    const adv = autre(p, uid)
    if (adv && !vus.has(adv)) vus.set(adv, { uid: adv, pseudo: p.pseudos[adv] ?? '?' })
  }
  return [...vus.values()]
}

/** Une partie terminée, vue par le joueur qui regarde ses statistiques. */
export interface PartieJouee {
  code: string
  /** Fin de la partie (ms), 0 si inconnue. */
  date: number
  resultat: 'victoire' | 'defaite' | 'egalite'
  mesPoints: number
  sesPoints: number
  /** Qui a abandonné, si la partie s'est finie ainsi : ses scores ne comptent pas dans les moyennes ni les records. */
  abandon: 'moi' | 'lui' | null
}

/** Résultats contre un adversaire, sur les parties terminées. */
export interface Bilan {
  uid: string
  pseudo: string
  victoires: number
  defaites: number
  egalites: number
  /** Les parties, de la plus récente à la plus ancienne. */
  parties: PartieJouee[]
  /** Points moyens par partie (abandons exclus), null s'il n'y en a aucune. */
  moyenne: { moi: number; lui: number } | null
  /** Meilleurs scores de chacun (abandons exclus). */
  record: { moi: number; lui: number }
  /** Plus large victoire et plus lourde défaite (écart de points, abandons exclus). */
  plusLargeVictoire: PartieJouee | null
  plusLourdeDefaite: PartieJouee | null
  /** Série en cours (résultats identiques d'affilée, en partant de la plus récente). */
  serie: { resultat: PartieJouee['resultat']; nombre: number } | null
  /** Plus longue série de victoires. */
  meilleureSerie: number
}

/** Les chiffres d'un bilan, calculés à partir de ses parties (de la plus récente à la plus ancienne). */
export function completerBilan(uid: string, pseudo: string, parties: PartieJouee[]): Bilan {
  const compte = (r: PartieJouee['resultat']) => parties.filter((p) => p.resultat === r).length
  const jouees = parties.filter((p) => !p.abandon)
  const ecart = (p: PartieJouee) => p.mesPoints - p.sesPoints
  let plusLargeVictoire: PartieJouee | null = null
  let plusLourdeDefaite: PartieJouee | null = null
  for (const p of jouees) {
    if (p.resultat === 'victoire' && (!plusLargeVictoire || ecart(p) > ecart(plusLargeVictoire))) plusLargeVictoire = p
    if (p.resultat === 'defaite' && (!plusLourdeDefaite || ecart(p) < ecart(plusLourdeDefaite))) plusLourdeDefaite = p
  }
  let serie: Bilan['serie'] = null
  if (parties.length) {
    const r = parties[0].resultat
    const n = parties.findIndex((p) => p.resultat !== r)
    serie = { resultat: r, nombre: n === -1 ? parties.length : n }
  }
  let meilleureSerie = 0
  let enCours = 0
  for (const p of parties) {
    enCours = p.resultat === 'victoire' ? enCours + 1 : 0
    meilleureSerie = Math.max(meilleureSerie, enCours)
  }
  const somme = (f: (p: PartieJouee) => number) => jouees.reduce((t, p) => t + f(p), 0)
  return {
    uid,
    pseudo,
    victoires: compte('victoire'),
    defaites: compte('defaite'),
    egalites: compte('egalite'),
    parties,
    moyenne: jouees.length ? { moi: somme((p) => p.mesPoints) / jouees.length, lui: somme((p) => p.sesPoints) / jouees.length } : null,
    record: { moi: Math.max(0, ...jouees.map((p) => p.mesPoints)), lui: Math.max(0, ...jouees.map((p) => p.sesPoints)) },
    plusLargeVictoire,
    plusLourdeDefaite,
    serie,
    meilleureSerie,
  }
}

/**
 * Bilan face à face avec chaque adversaire, sur les parties terminées (abandons compris : l'abandon donne la victoire à
 * l'autre). Le plus joué d'abord, puis par ordre alphabétique du pseudo ; le pseudo est celui de la partie la plus récente.
 */
export function bilansFaceAFace(parties: readonly Partie[], uid: string, depuis = 0): Bilan[] {
  const date = (p: Partie) => p.majLe?.toMillis?.() ?? Date.now()
  const parAdversaire = new Map<string, { pseudo: string; parties: PartieJouee[] }>()
  for (const p of [...parties].sort((a, b) => date(b) - date(a))) {
    const adv = autre(p, uid)
    // `depuis` : remise à zéro des statistiques sur cet appareil, les parties finies avant ne comptent plus.
    if (p.etat !== 'finie' || !adv || date(p) <= depuis) continue
    const a = parAdversaire.get(adv) ?? { pseudo: p.pseudos[adv] ?? '?', parties: [] }
    const gagnant = p.fin?.gagnant ?? null
    a.parties.push({
      code: p.code,
      date: p.majLe?.toMillis?.() ?? 0,
      resultat: gagnant === null ? 'egalite' : gagnant === uid ? 'victoire' : 'defaite',
      mesPoints: p.scores?.[uid] ?? 0,
      sesPoints: p.scores?.[adv] ?? 0,
      abandon: p.fin?.raison === 'abandon' ? (gagnant === uid ? 'lui' : 'moi') : null,
    })
    parAdversaire.set(adv, a)
  }
  const bilans = [...parAdversaire].map(([adv, a]) => completerBilan(adv, a.pseudo, a.parties))
  return bilans.sort((a, b) => b.parties.length - a.parties.length || a.pseudo.localeCompare(b.pseudo))
}

/**
 * Crée une partie et renvoie son code. `invite` : joueur à inviter tout de suite (il voit l'invitation dans l'appli) ;
 * `commence` : c'est au créateur de commencer contre lui (`quiCommence`), il joue alors sans attendre qu'il accepte.
 * `langue` : dictionnaire et jetons (le sac est tiré ici, elle ne change plus ensuite).
 */
export async function creerPartie(uid: string, pseudo: string, invite?: JoueurTrouve, commence = false, langue: Langue = 'fr'): Promise<string> {
  const code = nouveauCode()
  const { tires, sac } = piocher(tousLesJetons(langue), 7)
  const b = writeBatch(base())
  const partie: Omit<Partie, 'creeLe' | 'majLe'> & { creeLe: unknown; majLe: unknown } = {
    code,
    createur: uid,
    joueurs: [uid],
    pseudos: { [uid]: pseudo, ...(invite ? { [invite.uid]: invite.pseudo } : {}) },
    invites: invite ? [invite.uid] : [],
    refus: [],
    etat: 'attente',
    tour: invite && commence ? uid : null,
    plateau: plateauEnTexte(plateauVide()),
    sac: sac.join(''),
    scores: { [uid]: 0 },
    passes: 0,
    nbCoups: 0,
    dernier: null,
    fin: null,
    ...(langue !== 'fr' ? { langue } : {}),
    creeLe: serverTimestamp(),
    majLe: serverTimestamp(),
  }
  b.set(doc(base(), 'parties', code), partie)
  b.set(doc(base(), 'parties', code, 'chevalets', uid), { lettres: tires.join('') })
  await b.commit()
  if (invite) prevenir(code)
  return code
}

/**
 * Rejoint une partie en attente (il faut être en ligne). Qui commence alterne d'une partie à l'autre (`quiCommence`) ;
 * si le créateur a déjà joué son premier coup (`premierCoupAvantArrivee`), c'est lui qui a commencé : à moi de jouer.
 */
export async function rejoindre(code: string, uid: string, pseudo: string): Promise<void> {
  const ref = doc(base(), 'parties', code)
  const d = await getDoc(ref)
  if (!d.exists()) throw new Error('Cette partie n’existe plus.')
  const p = d.data() as Partie
  if (p.joueurs.includes(uid)) return
  if (p.etat !== 'attente') throw new Error('Cette partie a déjà deux joueurs')
  let premier = p.createur
  if (p.nbCoups === 0) {
    // Mes parties, pour retrouver la précédente contre le créateur ; illisibles, la partie commence quand même (par le créateur).
    const miennes = await getDocs(query(collection(base(), 'parties'), where('joueurs', 'array-contains', uid))).catch(() => null)
    premier = quiCommence(miennes?.docs.map((m) => m.data() as Partie) ?? [], p.createur, uid, code)
  }
  // Mes lettres se tirent maintenant, dans le sac tel qu'il est (après le premier coup du créateur, s'il a déjà joué).
  const { tires, sac } = piocher([...p.sac], 7)
  const b = writeBatch(base())
  b.update(ref, {
    joueurs: [p.createur, uid],
    [`pseudos.${uid}`]: pseudo,
    [`scores.${uid}`]: 0,
    etat: 'encours',
    tour: p.nbCoups > 0 ? uid : premier,
    premier,
    invites: [],
    sac: sac.join(''),
    majLe: serverTimestamp(),
  })
  b.set(doc(base(), 'parties', code, 'chevalets', uid), { lettres: tires.join('') })
  await b.commit()
  prevenir(code)
}

export async function supprimerPartie(code: string) {
  await deleteDoc(doc(base(), 'parties', code))
}

/**
 * Les invitations demandent une connexion : hors ligne, Firestore garderait l'écriture en file et ne répondrait qu'au
 * retour du réseau, laissant l'écran en attente (comme pour rejoindre une partie, voir plus haut).
 */
function exigerConnexion() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) throw new Error('Pas de connexion à Internet.')
}

/**
 * Invite un joueur de l'appli à une partie en attente (un seul invité à la fois : le nouveau remplace l'ancien). Tant
 * que le créateur n'a pas joué, on regarde qui commence contre ce joueur (on alterne, `quiCommence`) : si c'est le
 * créateur, il a le tour tout de suite et joue sans attendre que l'invité accepte (`premierCoupAvantArrivee`).
 * `parties` : celles du créateur ; null tant qu'elles ne sont pas lues (l'invité décidera alors en rejoignant).
 */
export async function inviter(p: Partie, invite: JoueurTrouve, parties: readonly Partie[] | null) {
  exigerConnexion()
  const ancien = p.invites?.[0]
  const commence = !!parties && quiCommence(parties, p.createur, invite.uid, p.code) === p.createur
  await updateDoc(doc(base(), 'parties', p.code), {
    invites: [invite.uid],
    refus: [],
    [`pseudos.${invite.uid}`]: invite.pseudo,
    ...(ancien && ancien !== invite.uid ? { [`pseudos.${ancien}`]: deleteField() } : {}),
    ...(p.nbCoups === 0 ? { tour: commence ? p.createur : null } : {}),
    majLe: serverTimestamp(),
  })
  prevenir(p.code)
}

/** La langue de la partie peut-elle encore changer ? Seulement pour son créateur, tant que personne n'a joué ni rejoint. */
export const langueModifiable = (p: Partie, uid: string): boolean => p.etat === 'attente' && p.createur === uid && p.nbCoups === 0

/**
 * Change la langue d'une partie qui n'a pas commencé (choix sur l'écran d'invitation) : le sac et le chevalet du
 * créateur sont tirés de nouveau avec les jetons de cette langue.
 */
export async function changerLangue(p: Partie, uid: string, langue: Langue) {
  exigerConnexion()
  if (!langueModifiable(p, uid) || (p.langue ?? 'fr') === langue) return
  const { tires, sac } = piocher(tousLesJetons(langue), 7)
  const b = writeBatch(base())
  b.update(doc(base(), 'parties', p.code), { langue, sac: sac.join(''), majLe: serverTimestamp() })
  b.set(doc(base(), 'parties', p.code, 'chevalets', uid), { lettres: tires.join('') })
  // Pas de `prevenir` : il renverrait la notification d'invitation ; l'invitation reçue se met à jour en direct.
  await b.commit()
}

/** Retire l'invitation envoyée (la partie reste, avec son code et son lien). */
export async function annulerInvitation(p: Partie) {
  exigerConnexion()
  const ancien = p.invites?.[0]
  await updateDoc(doc(base(), 'parties', p.code), {
    invites: [],
    refus: [],
    ...(ancien ? { [`pseudos.${ancien}`]: deleteField() } : {}),
    // Le premier coup sans attendre allait avec cette invitation.
    ...(p.nbCoups === 0 ? { tour: null } : {}),
    majLe: serverTimestamp(),
  })
}

/** Refuse une invitation reçue : le créateur le voit, la partie reste ouverte pour quelqu'un d'autre. */
export async function refuserInvitation(code: string, uid: string) {
  exigerConnexion()
  await updateDoc(doc(base(), 'parties', code), { invites: arrayRemove(uid), refus: arrayUnion(uid), majLe: serverTimestamp() })
  prevenir(code)
}

/** Invitations reçues, pas encore acceptées ni refusées (mise à jour en direct). */
export function ecouterInvitations(uid: string, rappel: (parties: Partie[]) => void, erreur?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    query(collection(base(), 'parties'), where('invites', 'array-contains', uid)),
    (s) => rappel(s.docs.map((d) => d.data() as Partie).filter((p) => p.etat === 'attente')),
    erreur,
  )
}

/** Parties où je joue (mise à jour en direct). */
export function ecouterMesParties(uid: string, rappel: (parties: Partie[]) => void, erreur?: (e: Error) => void): Unsubscribe {
  const q = query(collection(base(), 'parties'), where('joueurs', 'array-contains', uid))
  return onSnapshot(
    q,
    { includeMetadataChanges: true },
    (s) => rappel(s.docs.map((d) => ({ ...(d.data() as Partie), enAttente: d.metadata.hasPendingWrites }))),
    erreur,
  )
}

export function ecouterPartie(code: string, rappel: (p: Partie | null) => void, erreur?: (e: Error) => void): Unsubscribe {
  return onSnapshot(
    doc(base(), 'parties', code),
    { includeMetadataChanges: true },
    (d) => rappel(d.exists() ? { ...(d.data() as Partie), enAttente: d.metadata.hasPendingWrites } : null),
    erreur,
  )
}

export function ecouterChevalet(code: string, uid: string, rappel: (lettres: string[]) => void): Unsubscribe {
  return onSnapshot(doc(base(), 'parties', code, 'chevalets', uid), (d) => rappel(d.exists() ? [...(d.data().lettres as string)] : []))
}

export function ecouterCoups(code: string, rappel: (coups: CoupMulti[]) => void): Unsubscribe {
  return onSnapshot(query(collection(base(), 'parties', code, 'coups'), orderBy('n')), (s) =>
    rappel(s.docs.map((d) => d.data() as CoupMulti)),
  )
}

/**
 * Coups d'une partie terminée, datés (ms), pour les statistiques des mots. L'historique ne change plus : le cache de
 * Firestore suffit s'il a tous les coups (`nbCoups`), sinon on les lit sur le serveur.
 */
export async function lireCoupsTermines(p: Partie): Promise<(CoupMulti & { date?: number })[]> {
  const q = query(collection(base(), 'parties', p.code, 'coups'), orderBy('n'))
  let s = await getDocsFromCache(q).catch(() => null)
  if (!s || s.size < p.nbCoups) s = await getDocs(q)
  return s.docs.map((d) => {
    const { le, ...coup } = d.data() as CoupMulti & { le?: Timestamp | null }
    return { ...coup, date: le?.toMillis?.() }
  })
}

/** L'historique d'une partie à deux, tel que l'analyse de fin de partie le lit (le joueur est son identifiant). */
export function toursDeMulti(coups: readonly CoupMulti[]): TourAnalysable[] {
  return coups.map((c) => {
    const lieu = c.ref ? lireReference(c.ref) : null
    return {
      numero: c.n,
      joueur: c.uid,
      type: c.type,
      chevalet: c.chevalet ? [...c.chevalet] : undefined,
      coup: c.type === 'mot' && c.poses && c.mot && lieu ? { poses: c.poses, mot: c.mot, dir: lieu.dir, debut: lieu.debut, points: c.points } : undefined,
      nbChanges: c.nbChanges,
      points: c.points,
    }
  })
}

/** Un mot est joué avec son analyse (faite par le worker, qui détient le dictionnaire). */
type Action = { type: 'mot'; analyse: Analyse } | { type: 'change'; lettres: string[] } | { type: 'passe' }

/**
 * Joue un coup. Le lot d'écritures est envoyé sans attendre la réponse du serveur : hors ligne, il part au retour
 * du réseau. Renvoie un message d'erreur si le coup n'est pas permis ; si le serveur le refuse ensuite (règles de
 * sécurité, par exemple), `surRefus` en reçoit la raison, car l'écran revient alors à l'état d'avant le coup.
 */
export function jouerCoup(p: Partie, uid: string, chevalet: string[], action: Action, surRefus?: (message: string) => void): string | null {
  // Premier coup du créateur avant l'arrivée de son invité : la partie reste en attente, et personne n'a plus la main
  // jusqu'à ce qu'il rejoigne (c'est alors son tour, `rejoindre`).
  const avantArrivee = premierCoupAvantArrivee(p, uid)
  if (!avantArrivee && (p.etat !== 'encours' || p.tour !== uid)) return 'Ce n’est pas ton tour'
  const adversaire = autre(p, uid)
  const plateau = plateauDepuisTexte(p.plateau)
  const sac = [...p.sac]
  const n = p.nbCoups + 1
  let nouveauPlateau = plateau
  let nouveauSac = sac
  let nouveauChevalet = chevalet
  let points = 0
  let passes = p.passes
  let coup: CoupMulti
  if (action.type === 'mot') {
    const a = action.analyse
    if (a.erreur || !a.coup) return a.erreur ?? 'Coup invalide'
    if (!a.valide) return `Mot inconnu : ${a.motsInconnus.join(', ')}`
    const reste = retirerDuChevalet(chevalet, jetonsUtilises(a.coup.poses))
    if (!reste) return 'Ces lettres ne sont pas sur le chevalet'
    const pioche = piocher(sac, 7 - reste.length, undefined, reste)
    nouveauPlateau = jouer(plateau, a.coup.poses)
    nouveauSac = pioche.sac
    nouveauChevalet = [...reste, ...pioche.tires]
    points = a.points
    passes = 0
    const c = a.coup
    coup = { n, uid, type: 'mot', poses: c.poses, mot: c.mot, ref: reference(c.debut, c.dir), mots: a.mots.map((m) => m.affichage), points }
  } else if (action.type === 'change') {
    const r = changer(chevalet, sac, action.lettres)
    if ('erreur' in r) return r.erreur
    nouveauSac = r.sac
    nouveauChevalet = r.chevalet
    passes = 0
    coup = { n, uid, type: 'change', points: 0, nbChanges: action.lettres.length }
  } else {
    passes += 1
    coup = { n, uid, type: 'passe', points: 0 }
  }

  coup.chevalet = chevalet.join('')

  const scores = { ...p.scores, [uid]: (p.scores[uid] ?? 0) + points }
  // Les lettres de l'adversaire se déduisent du reste (utile pour les points de fin de partie). Avant son arrivée, il
  // n'en a pas encore, et la partie ne peut pas finir sur un seul coup.
  const fin = adversaire ? finDePartie(nouveauSac, [nouveauChevalet, lettresAdversaire(nouveauPlateau, nouveauSac, nouveauChevalet)], passes, n) : null
  let etat: Etat = avantArrivee ? 'attente' : 'encours'
  let finPartie: Partie['fin'] = null
  if (fin && adversaire) {
    etat = 'finie'
    scores[uid] += fin.ajustements[0]
    scores[adversaire] = (scores[adversaire] ?? 0) + fin.ajustements[1]
    const gagnant = scores[uid] === scores[adversaire] ? null : scores[uid] > scores[adversaire] ? uid : adversaire
    finPartie = { ajustements: { [uid]: fin.ajustements[0], [adversaire]: fin.ajustements[1] }, raison: fin.raison, gagnant }
  }

  const b = writeBatch(base())
  b.update(doc(base(), 'parties', p.code), {
    plateau: plateauEnTexte(nouveauPlateau),
    sac: nouveauSac.join(''),
    scores,
    passes,
    nbCoups: n,
    tour: etat === 'finie' ? null : adversaire,
    etat,
    fin: finPartie,
    dernier: { uid, type: coup.type, ...(coup.mot ? { mot: coup.mot } : {}), points },
    majLe: serverTimestamp(),
  })
  b.set(doc(base(), 'parties', p.code, 'chevalets', uid), { lettres: nouveauChevalet.join('') })
  b.set(doc(base(), 'parties', p.code, 'coups', String(n)), { ...coup, le: serverTimestamp() })
  // Avant l'arrivée de l'invité, rien de plus à lui dire : il a déjà reçu l'invitation.
  b.commit().then(() => avantArrivee || prevenir(p.code)).catch((e) => {
    console.error('Coup refusé par le serveur', e)
    surRefus?.('Coup non enregistré : ' + messageErreur(e))
  })
  return null
}

/** Abandon : la partie s'arrête, l'adversaire gagne. `surRefus` : voir `jouerCoup`. */
export function abandonner(p: Partie, uid: string, surRefus?: (message: string) => void) {
  const adversaire = autre(p, uid)
  const b = writeBatch(base())
  b.update(doc(base(), 'parties', p.code), {
    etat: 'finie',
    tour: null,
    fin: { ajustements: {}, raison: 'abandon', gagnant: adversaire },
    dernier: { uid, type: 'abandon', points: 0 },
    majLe: serverTimestamp(),
  })
  b.commit().then(() => prevenir(p.code)).catch((e) => {
    console.error('Abandon refusé', e)
    surRefus?.('Abandon non enregistré : ' + messageErreur(e))
  })
}

/**
 * Revérifie l'historique reçu : chaque mot doit être dans le dictionnaire et rapporter les points annoncés, et le
 * plateau final doit correspondre. `analyser` est l'analyse du worker. Renvoie les numéros des coups suspects.
 */
export async function verifierCoups(
  coups: CoupMulti[],
  plateauFinal: string,
  analyser: (plateau: string[], poses: Pose[]) => Promise<Analyse>,
): Promise<Set<number>> {
  const suspects = new Set<number>()
  let p = plateauVide()
  for (const c of coups) {
    if (c.type !== 'mot' || !c.poses) continue
    const a = await analyser(p, c.poses)
    if (!a.valide || a.points !== c.points) suspects.add(c.n)
    p = jouer(p, c.poses)
  }
  // Le plateau de la partie doit être exactement celui que donnent les coups de l'historique.
  if (coups.length && plateauEnTexte(p) !== plateauFinal) suspects.add(coups[coups.length - 1].n)
  return suspects
}
