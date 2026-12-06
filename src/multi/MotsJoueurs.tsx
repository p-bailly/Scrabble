// Statistiques des mots des parties à deux, pour l'onglet Stats : un classement de tous les joueurs (moi et chacun de
// mes adversaires, sur nos parties ensemble), qu'on trie en touchant une colonne, puis le détail des mots du joueur
// choisi. Les parties contre l'ordinateur n'y sont pas. Chargé à part (Firebase), comme `FaceAFace`.

import { useEffect, useState } from 'react'
import { naviguer } from '../lib/routeur'
import { JEUX, type Langue } from '../jeu/lettres'
import { nomCase } from '../jeu/plateau'
import { depuisRemiseAZero } from '../solo/remiseAZero'
import { Avatar } from './Avatar'
import { ecouterMesParties, lireCoupsTermines, type Partie } from './donnees'
import { utilisateur } from './firebase'
import { statsMots, type CoupRetenu, type PartieMots, type StatsMots } from './statsMots'

// Coups de chaque partie terminée, lus une fois par session : l'historique d'une partie finie ne change plus.
const lectures = new Map<string, Promise<PartieMots>>()

function lirePartie(p: Partie, date: number): Promise<PartieMots> {
  let l = lectures.get(p.code)
  if (!l) {
    l = lireCoupsTermines(p).then((coups) => ({ code: p.code, date, pseudos: p.pseudos, langue: p.langue, coups }))
    // Lecture ratée (hors ligne) : on réessaiera à la prochaine mise à jour de la liste des parties.
    l.catch(() => lectures.delete(p.code))
    lectures.set(p.code, l)
  }
  return l
}

type Colonne = 'mots' | 'pointsParCoup' | 'scrabbles' | 'record' | 'long'
const COLONNES: { cle: Colonne; nom: string; aide: string; valeur: (s: StatsMots) => number; texte?: (s: StatsMots) => string }[] = [
  { cle: 'mots', nom: 'Mots', aide: 'mots posés', valeur: (s) => s.mots },
  { cle: 'pointsParCoup', nom: 'Pts / coup', aide: 'points par coup', valeur: (s) => s.pointsParCoup, texte: (s) => s.pointsParCoup.toFixed(1).replace('.', ',') },
  { cle: 'scrabbles', nom: 'Scrab.', aide: 'scrabbles', valeur: (s) => s.scrabbles.length },
  { cle: 'record', nom: 'Record', aide: 'meilleur coup', valeur: (s) => s.record?.points ?? 0 },
  { cle: 'long', nom: 'Long', aide: 'mot le plus long', valeur: (s) => s.plusLong?.mot.length ?? 0 },
]

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`
const nombre = (n: number, decimales = 0) => n.toLocaleString('fr-FR', { maximumFractionDigits: decimales, minimumFractionDigits: decimales })
const jour = (ms: number) => (ms ? new Date(ms).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '')

export default function MotsJoueurs() {
  const [moi, setMoi] = useState<string | null>(null)
  const [stats, setStats] = useState<StatsMots[] | null>(null)
  const [erreur, setErreur] = useState('')
  const [tri, setTri] = useState<{ cle: Colonne; sens: 1 | -1 }>({ cle: 'pointsParCoup', sens: -1 })
  const [choisi, setChoisi] = useState<string | null>(null)

  useEffect(() => {
    let actif = true
    let arreter = () => {}
    let demande = 0
    utilisateur()
      .then((u) => {
        if (!actif) return
        if (!u) return setStats([])
        setMoi(u.uid)
        arreter = ecouterMesParties(
          u.uid,
          (parties) => {
            // Comme le bilan face à face : parties terminées depuis la dernière remise à zéro des statistiques.
            const depuis = depuisRemiseAZero()
            const finies = parties
              .map((p) => ({ p, date: p.majLe?.toMillis?.() ?? Date.now() }))
              .filter(({ p, date }) => p.etat === 'finie' && p.joueurs.length === 2 && date > depuis)
            const ici = ++demande
            Promise.all(finies.map(({ p, date }) => lirePartie(p, date)))
              .then((lues) => actif && ici === demande && setStats(statsMots(lues, u.uid)))
              .catch((e: Error) => actif && ici === demande && setErreur(e.message))
          },
          (e) => setErreur(e.message),
        )
      })
      .catch((e: Error) => actif && setErreur(e.message))
    return () => {
      actif = false
      arreter()
    }
  }, [])

  if (erreur) return <div className="vide-etat">Statistiques des mots indisponibles : {erreur}</div>
  if (!stats) return <div className="vide-etat">Chargement des mots…</div>
  if (stats.length === 0) return <div className="vide-etat">Aucun mot posé dans une partie à deux terminée pour l’instant.</div>

  const colonne = COLONNES.find((c) => c.cle === tri.cle)!
  const classement = [...stats].sort((a, b) => tri.sens * (colonne.valeur(a) - colonne.valeur(b)) || a.pseudo.localeCompare(b.pseudo))
  const s = stats.find((x) => x.uid === choisi) ?? stats[0]
  const estMoi = s.uid === moi
  return (
    <div className="mots-joueurs">
      <div className="note">Toi et chaque adversaire, sur vos parties ensemble. Touche une colonne pour trier, un joueur pour voir ses mots.</div>
      <div className="carte mj-classement">
        <table className="mj-table">
          <thead>
            <tr>
              <th scope="col" className="mj-col-joueur">
                Joueur
              </th>
              {COLONNES.map((c) => {
                const actif = c.cle === tri.cle
                return (
                  <th key={c.cle} scope="col" aria-sort={actif ? (tri.sens < 0 ? 'descending' : 'ascending') : undefined}>
                    <button
                      type="button"
                      aria-label={'Trier par ' + c.aide}
                      onClick={() => setTri({ cle: c.cle, sens: actif ? (-tri.sens as 1 | -1) : -1 })}
                    >
                      {c.nom}
                      <span className="mj-fleche" aria-hidden="true">
                        {actif ? (tri.sens < 0 ? '▼' : '▲') : ''}
                      </span>
                    </button>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {classement.map((j, i) => (
              <tr key={j.uid} className={j.uid === s.uid ? 'choisi' : undefined} onClick={() => setChoisi(j.uid)}>
                <th scope="row" className="mj-joueur">
                  <button type="button" aria-pressed={j.uid === s.uid}>
                    <span className="mj-rang">{i + 1}</span>
                    <Avatar uid={j.uid} nom={j.pseudo} fond={j.uid === moi ? 'var(--accent)' : 'var(--bord)'} />
                    <span className="mj-nom">{j.uid === moi ? 'Toi' : j.pseudo}</span>
                  </button>
                </th>
                {COLONNES.map((c) => (
                  <td key={c.cle} className={c.cle === tri.cle ? 'trie' : undefined}>
                    {c.texte ? c.texte(j) : nombre(c.valeur(j))}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <h2>{estMoi ? 'Mes mots' : `Les mots de ${s.pseudo}`}</h2>
      <div className="note">
        {estMoi ? `Sur tes ${pluriel(s.parties, 'partie')} à deux terminée${s.parties > 1 ? 's' : ''}` : `Sur vos ${pluriel(s.parties, 'partie')} ensemble`}
      </div>
      <Detail s={s} estMoi={estMoi} />
    </div>
  )
}

/** Le détail des mots d'un joueur. */
function Detail({ s, estMoi }: { s: StatsMots; estMoi: boolean }) {
  const [tousScrabbles, setTousScrabbles] = useState(false)
  const scrabbles = tousScrabbles ? s.scrabbles : s.scrabbles.slice(0, 5)
  const maxLongueur = Math.max(1, ...s.longueurs)
  const maxCase = Math.max(1, ...s.cases)
  const casesJouees = s.cases
    .map((n, pos) => ({ n, pos }))
    .filter((c) => c.n > 0)
    .sort((a, b) => b.n - a.n || a.pos - b.pos)
    .slice(0, 3)
  const records: [string, CoupRetenu | null, string][] = [
    ['Coup le plus payant', s.record, s.record ? `${s.record.points} pts` : ''],
    ['Plus beau scrabble', s.plusBeauScrabble, s.plusBeauScrabble ? `${s.plusBeauScrabble.points} pts` : ''],
    ['Mot le plus long', s.plusLong, s.plusLong ? pluriel(s.plusLong.mot.length, 'lettre') : ''],
    ['Le plus de mots d’un coup', s.plusDeMots, s.plusDeMots ? `${s.plusDeMots.mots.length} mots` : ''],
  ]
  return (
    <>
      <div className="mj-chiffres">
        <Chiffre etiquette="Mots posés" valeur={nombre(s.mots)} detail={`${nombre(s.mots / Math.max(1, s.parties), 1)} par partie`} />
        <Chiffre etiquette="Mots différents" valeur={nombre(s.differents)} detail={estMoi ? 'ton vocabulaire' : 'son vocabulaire'} />
        <Chiffre etiquette="Points par coup" valeur={nombre(s.pointsParCoup, 1)} detail="en moyenne" />
        <Chiffre
          etiquette="Scrabbles"
          valeur={nombre(s.scrabbles.length)}
          detail={
            s.scrabbles.length === 0
              ? 'pas encore'
              : s.scrabbles.length >= s.parties
                ? `${nombre(s.scrabbles.length / s.parties, 1)} par partie`
                : `1 toutes les ${nombre(s.parties / s.scrabbles.length, 1)} parties`
          }
        />
      </div>

      <h2>Records</h2>
      <div className="liste">
        {records.map(([titre, c, valeur]) =>
          c ? (
            <button type="button" className="ligne mj-record" key={titre} onClick={() => naviguer('partie/' + c.code + '/analyse')}>
              <span className="mj-record-entete">
                <span className="mj-etiquette">{titre}</span>
                <span className="mj-valeur">{valeur}</span>
              </span>
              <MotJetons mot={c.mot} langue={c.langue} />
              <span className="note">
                {titre === 'Le plus de mots d’un coup' ? c.mots.join(', ') + ' · ' : ''}
                {titre !== 'Coup le plus payant' && titre !== 'Plus beau scrabble' ? `${c.points} pts · ` : ''}
                contre {c.contre} · {jour(c.date)}
              </span>
            </button>
          ) : null,
        )}
      </div>

      <h2>Scrabbles</h2>
      <div className="carte mj-resume">
        <span className="mj-gros">{s.scrabbles.length}</span>
        <span className="note">
          {s.scrabbles.length === 0
            ? 'Pas encore de scrabble.'
            : `${pluriel(s.scrabbles.length, 'scrabble')} (7 lettres posées d’un coup).` +
              (s.scrabblesMaxPartie > 1 ? ` Record : ${s.scrabblesMaxPartie} dans la même partie.` : '')}
        </span>
      </div>
      {scrabbles.length > 0 && (
        <div className="liste">
          {scrabbles.map((c) => (
            <button type="button" className="ligne" key={c.code + c.mot + c.date} onClick={() => naviguer('partie/' + c.code + '/analyse')}>
              <div className="principal">
                <div className="mot">
                  <MotTexte mot={c.mot} />
                </div>
                <div className="note">
                  {jour(c.date)} · contre {c.contre}
                  {/[a-z]/.test(c.mot) && ' · avec un joker'}
                </div>
              </div>
              <span className="pts">{c.points}</span>
            </button>
          ))}
          {s.scrabbles.length > 5 && (
            <button type="button" className="bouton discret" onClick={() => setTousScrabbles(!tousScrabbles)}>
              {tousScrabbles ? 'Voir moins' : `Voir les ${s.scrabbles.length} scrabbles`}
            </button>
          )}
        </div>
      )}

      {s.fetiches.length > 0 && (
        <>
          <h2>Mots fétiches</h2>
          <div className="carte mj-fetiches">
            {s.fetiches.map((f) => (
              <span key={f.mot} className="mj-fetiche">
                {f.mot}
                <span className="mj-fois">×{f.fois}</span>
              </span>
            ))}
          </div>
        </>
      )}

      <h2>Longueur des mots</h2>
      <div className="carte">
        <div className="mj-histo" role="img" aria-label={'Mots par longueur : ' + s.longueurs.map((n, i) => `${i + 2} lettres ${n}`).join(', ')}>
          {s.longueurs.map((n, i) => (
            <div key={i} className="mj-barre">
              <span className="mj-nb">{n || ''}</span>
              <div className={i + 2 >= 7 ? 'longs' : undefined} style={{ height: `${n ? Math.max(3, (100 * n) / maxLongueur) : 0}%` }} />
            </div>
          ))}
        </div>
        <div className="mj-histo-axe" aria-hidden="true">
          {s.longueurs.map((_, i) => (
            <span key={i}>{i + 2}</span>
          ))}
        </div>
        <div className="note">Lettres par mot. Les mots de 7 lettres et plus en vert.</div>
      </div>

      {s.lettresCheres.length > 0 && (
        <>
          <h2>Lettres chères</h2>
          <div className="carte mj-cheres">
            {s.lettresCheres.map((l) => (
              <div key={l.lettre} className="mj-chere">
                <MotJetons mot={l.lettre} langue="fr" />
                <span className="principal">
                  Posée {l.fois} fois
                  <span className="note">{l.surLT ? `dont ${l.surLT} sur une case lettre compte triple` : 'jamais sur une case lettre compte triple'}</span>
                </span>
                <span className="mj-moyenne">
                  <strong>{nombre(l.pointsMoyens)}</strong>
                  <span className="note">pts / coup</span>
                </span>
              </div>
            ))}
          </div>
        </>
      )}

      {s.jokers.nombre > 0 && (
        <>
          <h2>Jokers</h2>
          <div className="carte mj-resume">
            <span className="mj-gros">{s.jokers.nombre}</span>
            <span className="note">
              {s.jokers.nombre > 1 ? 'jokers posés' : 'joker posé'}, {nombre(s.jokers.pointsMoyens)} pts en moyenne pour un coup avec joker
              {s.jokers.lettre && `. Lettre préférée : ${s.jokers.lettre}`}
            </span>
          </div>
        </>
      )}

      <h2>Cases les plus jouées</h2>
      <div className="carte">
        <div className="mj-plateau" role="img" aria-label={'Cases les plus jouées : ' + casesJouees.map((c) => `${nomCase(c.pos)}, ${c.n}`).join(' ; ')}>
          {s.cases.map((n, pos) => (
            <div key={pos} style={{ background: `color-mix(in srgb, var(--accent) ${Math.round((100 * n) / maxCase)}%, var(--surface-2))` }} />
          ))}
        </div>
        <div className="mj-legende" aria-hidden="true">
          <span className="note">Rarement</span>
          <span className="mj-degrade" />
          <span className="note">Souvent</span>
        </div>
        {casesJouees.length > 0 && (
          <div className="note">
            En tête : {casesJouees.map((c) => `${nomCase(c.pos)} (${pluriel(c.n, 'lettre')})`).join(', ')}.
          </div>
        )}
      </div>

      {s.duMois && (
        <>
          <h2>Coup du mois</h2>
          <button type="button" className="carte carte-accent mj-mois" onClick={() => naviguer('partie/' + s.duMois!.code + '/analyse')}>
            <MotJetons mot={s.duMois.mot} langue={s.duMois.langue} />
            <span>
              {s.duMois.points} pts le {jour(s.duMois.date)} contre {s.duMois.contre} : le meilleur coup des 30 derniers jours.
            </span>
          </button>
        </>
      )}
    </>
  )
}

function Chiffre({ etiquette, valeur, detail }: { etiquette: string; valeur: string; detail: string }) {
  return (
    <div className="stat">
      <div className="etiquette">{etiquette}</div>
      <div className="valeur">{valeur}</div>
      <div className="note">{detail}</div>
    </div>
  )
}

/** Un mot en texte, ses jokers (minuscules) en rouge comme ailleurs dans l'appli. */
function MotTexte({ mot }: { mot: string }) {
  return (
    <>
      {[...mot].map((l, i) =>
        l >= 'a' && l <= 'z' ? (
          <span key={i} className="j">
            {l}
          </span>
        ) : (
          l
        ),
      )}
    </>
  )
}

/** Un mot en petits jetons, avec la valeur des lettres dans la langue de la partie (rien sur un joker). */
function MotJetons({ mot, langue }: { mot: string; langue: Langue }) {
  const valeurs = JEUX[langue].valeurs
  return (
    <span className="mj-mot" aria-label={mot.toUpperCase()}>
      {[...mot].map((l, i) => {
        const joker = l >= 'a' && l <= 'z'
        return (
          <span key={i} className={'mj-jeton' + (joker ? ' joker' : '')} aria-hidden="true">
            {l.toUpperCase()}
            {!joker && <span className="points">{valeurs[l]}</span>}
          </span>
        )
      })}
    </span>
  )
}
