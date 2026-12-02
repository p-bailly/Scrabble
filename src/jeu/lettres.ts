// Lettres du Scrabble : répartition des jetons et valeurs, en français (102 jetons) et en anglais (100 jetons).
//
// Conventions utilisées dans tout le module :
//  - une lettre « normale » est une majuscule de A à Z ;
//  - le joker sur le chevalet ou dans le sac est « ? » ;
//  - un joker posé sur le plateau est la minuscule de la lettre qu'il représente (« e » = joker joué en E).

export const JOKER = '?'

export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** Langue d'une partie : elle fixe le dictionnaire, la répartition des jetons et leurs valeurs. */
export type Langue = 'fr' | 'en'

export const LANGUES: readonly Langue[] = ['fr', 'en']

export const NOM_LANGUE: Readonly<Record<Langue, string>> = { fr: 'Français', en: 'Anglais' }

/** Nombre de jetons de chaque lettre et valeurs, par langue (102 jetons en français, 100 en anglais). */
export const JEUX: Readonly<Record<Langue, { distribution: Readonly<Record<string, number>>; valeurs: Readonly<Record<string, number>> }>> = {
  fr: {
    distribution: {
      A: 9, B: 2, C: 2, D: 3, E: 15, F: 2, G: 2, H: 2, I: 8, J: 1, K: 1, L: 5, M: 3,
      N: 6, O: 6, P: 2, Q: 1, R: 6, S: 6, T: 6, U: 6, V: 2, W: 1, X: 1, Y: 1, Z: 1,
      [JOKER]: 2,
    },
    valeurs: {
      A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 10, L: 1, M: 2,
      N: 1, O: 1, P: 3, Q: 8, R: 1, S: 1, T: 1, U: 1, V: 4, W: 10, X: 10, Y: 10, Z: 10,
      [JOKER]: 0,
    },
  },
  en: {
    distribution: {
      A: 9, B: 2, C: 2, D: 4, E: 12, F: 2, G: 3, H: 2, I: 9, J: 1, K: 1, L: 4, M: 2,
      N: 6, O: 8, P: 2, Q: 1, R: 6, S: 4, T: 6, U: 4, V: 2, W: 2, X: 1, Y: 2, Z: 1,
      [JOKER]: 2,
    },
    valeurs: {
      A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3,
      N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10,
      [JOKER]: 0,
    },
  },
}

// Langue active : celle de la partie affichée (l'écran de jeu la choisit, le Worker aussi avant chaque calcul). Une
// seule partie se joue à la fois, d'où ce réglage global plutôt qu'un paramètre passé à chaque calcul de score.
// Les trois exports ci-dessous suivent la langue active (liaisons vivantes des modules ES).
let active: Langue = 'fr'

/** Nombre de jetons de chaque lettre, dans la langue active. */
export let DISTRIBUTION: Readonly<Record<string, number>> = JEUX.fr.distribution

/** Valeur de chaque lettre, dans la langue active. */
export let VALEURS: Readonly<Record<string, number>> = JEUX.fr.valeurs

/** Valeur indexée par code de lettre (0 = A … 25 = Z), pour les calculs rapides. */
export let VALEUR_CODE: readonly number[] = [...ALPHABET].map((l) => VALEURS[l])

export const langueActive = (): Langue => active

/** Change la langue active (sans effet si c'est déjà elle). */
export function choisirLangue(langue: Langue) {
  if (langue === active) return
  active = langue
  DISTRIBUTION = JEUX[langue].distribution
  VALEURS = JEUX[langue].valeurs
  VALEUR_CODE = [...ALPHABET].map((l) => VALEURS[l])
}

/** Voyelles pour la validation des tirages. Convention de l'appli : le Y est une voyelle. */
export const VOYELLES = new Set(['A', 'E', 'I', 'O', 'U', 'Y'])

export const estJoker = (t: string): boolean => t === JOKER || (t >= 'a' && t <= 'z')

/** Valeur d'un jeton : 0 pour un joker (sur le chevalet ou posé), sinon la valeur de la lettre. */
export function valeur(t: string): number {
  return estJoker(t) ? 0 : (VALEURS[t] ?? 0)
}

/** Code 0..25 d'une lettre, majuscule ou minuscule (joker posé). */
export const code = (l: string): number => (l.toUpperCase().charCodeAt(0) - 65)

/** Tous les jetons du jeu (102 en français, 100 en anglais), dans l'ordre alphabétique. */
export function tousLesJetons(langue: Langue = active): string[] {
  const jetons: string[] = []
  for (const [lettre, n] of Object.entries(JEUX[langue].distribution)) for (let i = 0; i < n; i++) jetons.push(lettre)
  return jetons
}

/** Somme des valeurs d'un ensemble de jetons. */
export const sommeValeurs = (jetons: readonly string[]): number => jetons.reduce((s, t) => s + valeur(t), 0)
