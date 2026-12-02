// Langue d'une partie (contre l'ordinateur ou à deux) : choix au lancement, et mention discrète ensuite.

import { LANGUES, NOM_LANGUE, type Langue } from '../jeu/lettres'

/** « · anglais » derrière le nom d'une partie qui n'est pas en français (rien sinon). */
export const mentionLangue = (langue: Langue | undefined): string => (langue && langue !== 'fr' ? ' · ' + NOM_LANGUE[langue].toLowerCase() : '')

/**
 * Texte d'invite de la ligne sous le chevalet, précédé de la langue si la partie n'est pas en français (le titre de
 * l'écran de jeu, déjà serré sur téléphone, ne la montre pas).
 */
export const avecLangue = (texte: string, langue: Langue | undefined): string =>
  langue && langue !== 'fr' ? `${NOM_LANGUE[langue]} · ${texte[0].toLowerCase()}${texte.slice(1)}` : texte

/** Choix du dictionnaire et des jetons d'une nouvelle partie. */
export function ChoixLangue({ langue, onChange, desactive }: { langue: Langue; onChange: (l: Langue) => void; desactive?: boolean }) {
  return (
    <div className="champ">
      Langue (dictionnaire et points des lettres)
      <div className="segments">
        {LANGUES.map((l) => (
          <button
            key={l}
            type="button"
            className={langue === l ? 'actif' : ''}
            aria-pressed={langue === l}
            disabled={desactive}
            onClick={() => langue !== l && onChange(l)}
          >
            {NOM_LANGUE[l]}
          </button>
        ))}
      </div>
    </div>
  )
}
