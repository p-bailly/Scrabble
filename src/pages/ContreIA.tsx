// Partie classique contre l'ordinateur : cinq niveaux, du débutant au champion. Tout se passe sur l'appareil (le
// choix du coup de l'IA se fait dans le Web Worker du moteur) et marche hors ligne.

import { useCallback, useEffect, useMemo, useState } from 'react'
import { Apercu, DernierCoup, Loupe, Mot, SaisieVerifier, useAnalyse } from '../composants/Apercu'
import { Changement } from '../composants/Changement'
import { DefinitionMot } from '../composants/Definition'
import { Chevalet, ChoixJoker, TuileVolante, useEdition } from '../composants/edition'
import { EnteteRetour, Feuille } from '../composants/Entete'
import { ChoixLangue, avecLangue, mentionLangue } from '../composants/Langue'
import {
  BarreJeu,
  BarreStatut,
  ColonneJeu,
  ContenuPanneau,
  NomJoueur,
  PanneauBas,
  texteDernierTour,
  useMasquerOnglets,
} from '../composants/EcranJeu'
import { IconeHistorique, IconeMelanger, IconeMenu, IconeOk, IconeRappeler } from '../composants/Icones'
import { Plateau } from '../composants/Plateau'
import { BoutonSac, Sac } from '../composants/Sac'
import { FeuilleVerifier } from '../composants/VerifierMot'
import { lettresNonVues } from '../jeu/classique'
import {
  abandonnerIA,
  aides,
  annulerCoup,
  appliquerDecision,
  changerIA,
  chevaletAdverseConnu,
  demanderIndiceIA,
  indicesDuTour,
  jouerMotIA,
  memoriserAvant,
  nouvellePartieIA,
  passerIA,
  peutAnnuler,
  premierCamp,
  type Camp,
  type CoupIA,
  type PartieIA,
} from '../jeu/contreIA'
import { reference, type Coup } from '../jeu/coup'
import { INDICES, NOM_INDICE, texteIndice } from '../jeu/duplicate'
import { NIVEAUX, PROFILS, type NiveauIA } from '../jeu/ia'
import { choisirLangue } from '../jeu/lettres'
import { plateauDepuisTexte } from '../jeu/plateau'
import { lireReglages } from '../lib/reglages'
import { naviguer } from '../lib/routeur'
import { chargerDico, chercherCoups, decisionIA } from '../moteur/moteur'
import {
  archiverIA,
  bilanParNiveau,
  ecrireReglagesIA,
  enregistrerPartieIA,
  lireReglagesIA,
  abandonnerPartieIA,
  retirerPartieIA,
  trouverPartieIAEnCours,
  type ReglagesIA,
} from '../solo/sauvegardeIA'

/** Temps minimal de « réflexion » de l'IA, pour qu'on voie son coup arriver. */
const REFLEXION_MIN = 800

const NOM_CAMP: Record<Camp, string> = { moi: 'Toi', ia: 'L’ordinateur' }

/** Sans `id` : l'accueil, où l'on commence une partie. Avec : cette partie, à reprendre là où elle en était. */
export function ContreIA({ id }: { id?: string }) {
  const [partie, setPartie] = useState<PartieIA | null>(() => (id ? trouverPartieIAEnCours(id) : null))

  // Une partie en cours est sauvegardée à chaque coup ; terminée, elle quitte les parties en cours pour l'historique.
  const changer = useCallback((p: PartieIA) => {
    setPartie(p)
    if (p.finie) {
      retirerPartieIA(p.id)
      archiverIA(p)
    } else enregistrerPartieIA(p)
  }, [])

  // Partie introuvable (abandonnée depuis le menu Solo, par exemple) : retour à l'accueil.
  useEffect(() => {
    if (id && !partie) naviguer('solo/ia', true)
  }, [id, partie])

  if (!partie) return <AccueilIA />
  return (
    <EcranIA
      partie={partie}
      onChange={changer}
      onRevanche={(p) => {
        enregistrerPartieIA(p)
        naviguer('solo/ia/' + encodeURIComponent(p.id), true)
      }}
      onPause={() => naviguer('solo')}
      onQuitter={() => naviguer('solo')}
    />
  )
}

/** Nom d'un niveau à afficher. */
export const nomNiveau = (n: NiveauIA) => PROFILS[n].nom

/** Commence une partie avec les réglages donnés (enregistrés pour la prochaine fois) et l'ouvre. */
export function lancerPartieIA(reglages: ReglagesIA) {
  ecrireReglagesIA(reglages)
  const premier: Camp = reglages.premier === 'hasard' ? (Math.random() < 0.5 ? 'moi' : 'ia') : reglages.premier
  const p = nouvellePartieIA(reglages.niveau, premier, undefined, undefined, reglages.langue)
  enregistrerPartieIA(p)
  naviguer('solo/ia/' + encodeURIComponent(p.id))
}

/** Accueil : un gros bouton « Jouer » au dernier niveau choisi ; le niveau et qui commence se changent au besoin. */
function AccueilIA() {
  const [reglages, setReglages] = useState<ReglagesIA>(lireReglagesIA)
  const [choixNiveau, setChoixNiveau] = useState(false)
  const [dico, setDico] = useState('')
  const bilan = useMemo(() => bilanParNiveau(), [])

  useEffect(() => {
    let actuel = true
    setDico('')
    chargerDico(reglages.langue)
      .then((d) => actuel && setDico(`${d.nom} · ${d.nbMots.toLocaleString('fr-FR')} mots`))
      .catch((e: Error) => actuel && setDico('Dictionnaire indisponible : ' + e.message))
    return () => {
      actuel = false
    }
  }, [reglages.langue])

  const niveaux = NIVEAUX.map((n) => ({ niveau: n, nom: PROFILS[n].nom, texte: PROFILS[n].description }))
  const choisir = (niveau: NiveauIA) => {
    const suite = { ...reglages, niveau }
    setReglages(suite)
    ecrireReglagesIA(suite)
    setChoixNiveau(false)
  }

  return (
    <div className="contenu">
      <EnteteRetour titre="Contre l’ordinateur" vers="solo" />
      <div className="carte" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <p style={{ margin: 0, lineHeight: 1.5 }}>
          Une vraie partie de Scrabble contre l’ordinateur : chacun son chevalet, on joue à tour de rôle.
        </p>
        <button type="button" className="bouton principal large" style={{ minHeight: 56 }} onClick={() => lancerPartieIA(reglages)}>
          Jouer
        </button>
        <div className="reglage">
          <div className="texte">
            <div className="titre">
              Niveau : <b>{nomNiveau(reglages.niveau)}</b>
            </div>
          </div>
          <button type="button" className="bouton" aria-expanded={choixNiveau} onClick={() => setChoixNiveau(!choixNiveau)}>
            {choixNiveau ? 'Fermer' : 'Changer'}
          </button>
        </div>
        <ChoixLangue
          langue={reglages.langue}
          onChange={(langue) => {
            const suite = { ...reglages, langue }
            setReglages(suite)
            ecrireReglagesIA(suite)
          }}
        />
        {choixNiveau && (
          <div className="liste">
            {niveaux.map(({ niveau, nom, texte }) => {
              const b = bilan.find((x) => x.niveau === niveau)!
              return (
                <button
                  key={niveau}
                  type="button"
                  className={'ligne' + (reglages.niveau === niveau ? ' choisie' : '')}
                  style={{ background: 'var(--surface-2)' }}
                  onClick={() => choisir(niveau)}
                  aria-pressed={reglages.niveau === niveau}
                >
                  <div className="principal">
                    <div style={{ fontWeight: 700 }}>{nom}</div>
                    <div className="note">{texte}</div>
                  </div>
                  {b.parties > 0 && (
                    <div style={{ textAlign: 'right' }}>
                      <div className="pts">{b.victoires} V</div>
                      <div className="note">sur {b.parties}</div>
                    </div>
                  )}
                </button>
              )
            })}
          </div>
        )}
        <details className="options">
          <summary>Plus d’options</summary>
          <div className="champ">
            Qui commence ?
            <div className="segments">
              {(
                [
                  ['hasard', 'Au hasard'],
                  ['moi', 'Moi'],
                  ['ia', 'L’ordinateur'],
                ] as const
              ).map(([valeur, texte]) => (
                <button
                  key={valeur}
                  type="button"
                  className={reglages.premier === valeur ? 'actif' : ''}
                  onClick={() => setReglages({ ...reglages, premier: valeur })}
                >
                  {texte}
                </button>
              ))}
            </div>
          </div>
          <span className="note">{dico || 'Chargement du dictionnaire…'}</span>
        </details>
      </div>
    </div>
  )
}

/** Phrase décrivant un coup de l'historique. */
function decrire(c: CoupIA) {
  const qui = c.camp === 'moi' ? 'Tu as' : 'L’ordinateur a'
  if (c.type === 'mot') return { texte: `${qui} joué`, coup: c.coup! }
  if (c.type === 'change') return { texte: `${qui} changé ${c.nbChanges} lettre${(c.nbChanges ?? 0) > 1 ? 's' : ''}`, coup: null }
  return { texte: `${qui} passé`, coup: null }
}

function EcranIA({
  partie,
  onChange,
  onRevanche,
  onPause,
  onQuitter,
}: {
  partie: PartieIA
  onChange: (p: PartieIA) => void
  /** Revanche : la nouvelle partie, déjà prête. */
  onRevanche: (p: PartieIA) => void
  onPause: () => void
  onQuitter: () => void
}) {
  useMasquerOnglets()
  // Valeurs des lettres et dictionnaire de la partie (App remet le français en quittant l'écran).
  choisirLangue(partie.langue ?? 'fr')
  const plateau = useMemo(() => plateauDepuisTexte(partie.plateau), [partie.plateau])
  const chevalet = partie.chevalets.moi
  const edition = useEdition(plateau, chevalet, undefined, 'ia.' + partie.id)
  const analyse = useAnalyse(plateau, edition.poses)
  const nonVues = useMemo(() => lettresNonVues(plateau, chevalet), [plateau, chevalet])
  const aMoi = !partie.finie && partie.tour === 'moi'
  const [message, setMessage] = useState('')
  const [menu, setMenu] = useState(false)
  const [changement, setChangement] = useState(false)
  const [historique, setHistorique] = useState(false)
  const [feuilleSac, setFeuilleSac] = useState(false)
  // Mot de la fenêtre « Vérifier un mot » ; null = fermée.
  const [feuilleVerifier, setFeuilleVerifier] = useState<string | null>(null)
  // Coup de l'historique dont on lit la définition (numéro du coup).
  const [defOuverte, setDefOuverte] = useState<number | null>(null)
  const [feuilleIndices, setFeuilleIndices] = useState(false)
  // Le meilleur coup du chevalet, cherché à l'ouverture des indices (undefined : en cours ; null : aucun coup possible).
  const [top, setTop] = useState<Coup | null | undefined>(undefined)
  // L'IA n'a pas pu jouer (dictionnaire introuvable…) ; `essai` relance sa réflexion.
  const [erreurIA, setErreurIA] = useState('')
  const [essai, setEssai] = useState(0)

  // Tour de l'IA : le worker choisit son coup, qui est joué après une courte pause.
  useEffect(() => {
    if (partie.finie || partie.tour !== 'ia') return
    let actuel = true
    const debut = Date.now()
    setErreurIA('')
    decisionIA({
      niveau: partie.niveau,
      plateau,
      chevalet: partie.chevalets.ia,
      sac: partie.sac.length,
      adversaire: chevaletAdverseConnu(partie, 'ia'),
    })
      .then(async (d) => {
        const attente = REFLEXION_MIN - (Date.now() - debut)
        if (attente > 0) await new Promise((r) => setTimeout(r, attente))
        if (!actuel) return
        const suite = appliquerDecision(partie, d)
        if ('erreur' in suite) setErreurIA(suite.erreur)
        else onChange(suite)
      })
      .catch((e: Error) => actuel && setErreurIA(e.message))
    return () => {
      actuel = false
    }
  }, [partie, plateau, onChange, essai])

  // Un de mes coups : on garde la partie d'avant, pour pouvoir l'annuler.
  const appliquer = (r: PartieIA | { erreur: string }) => {
    if ('erreur' in r) {
      setMessage(r.erreur)
      return
    }
    setMessage('')
    edition.rappeler()
    onChange(memoriserAvant(partie, r))
  }

  const annuler = () => {
    const r = annulerCoup(partie)
    if ('erreur' in r) return setMessage(r.erreur)
    setMessage('')
    edition.rappeler()
    onChange(r)
  }

  // Indices : on cherche le meilleur coup du chevalet quand la fenêtre s'ouvre.
  useEffect(() => {
    if (!feuilleIndices || !aMoi) return
    let actuel = true
    setTop(undefined)
    chercherCoups(plateau, chevalet, 1).then(
      (r) => actuel && setTop(r.coups[0] ?? null),
      () => actuel && setTop(null),
    )
    return () => {
      actuel = false
    }
  }, [feuilleIndices, aMoi, plateau, chevalet])
  const reveles = indicesDuTour(partie)

  const dernier = partie.coups.at(-1)
  const derniers = useMemo(() => new Set(dernier?.coup ? dernier.coup.poses.map((p) => p.pos) : []), [dernier])
  const { moi, ia } = partie.scores
  const profil = PROFILS[partie.niveau]
  const moiPremier = premierCamp(partie) === 'moi'
  const dernierTour = texteDernierTour(moiPremier, 'l’ordinateur')

  const boutons = (
    <>
      <button type="button" className="bouton-icone" onClick={() => setHistorique(true)} aria-label="Historique des coups">
        <IconeHistorique />
      </button>
      {!partie.finie && (
        <button type="button" className="bouton-icone" onClick={() => setMenu(true)} aria-label="Menu de la partie">
          <IconeMenu />
        </button>
      )}
    </>
  )

  return (
    <div className="ecran-jeu">
      <BarreJeu
        onRetour={onQuitter}
        libelleRetour="Retour"
        titre={`Contre ${profil.nom}`}
        pastille={<BoutonSac sac={nonVues.length} onClick={() => setFeuilleSac(true)} />}
        droite={boutons}
      />
      <Plateau
        pleine
        plateau={plateau}
        poses={edition.posesCarte}
        derniers={derniers}
        curseur={aMoi ? edition.etat.curseur : null}
        cible={edition.cible}
        onCase={aMoi ? edition.toucherCase : () => false}
        onAppuiPose={edition.appuiPose}
      />
      <ColonneJeu>
        <Chevalet edition={edition} />
        {aMoi && <Apercu analyse={analyse} indice={avecLangue('Pose ton mot, ou vérifie-en un ici', partie.langue)} onVerifier={(mot) => setFeuilleVerifier(mot ?? '')} />}
        {!partie.finie && !aMoi && !erreurIA && (
          <SaisieVerifier indice={avecLangue('L’ordinateur réfléchit…', partie.langue)} onVerifier={(mot) => setFeuilleVerifier(mot ?? '')} />
        )}
        {!partie.finie && !aMoi && erreurIA && (
          <div className="apercu avec-loupe">
            <span className="mots ecart-neg">L’ordinateur ne peut pas jouer : {erreurIA}</span>
            <button type="button" className="bouton" onClick={() => setEssai((n) => n + 1)}>
              Réessayer
            </button>
            <Loupe onVerifier={(mot) => setFeuilleVerifier(mot ?? '')} />
          </div>
        )}
        {dernier && !partie.finie && (
          <DernierCoup
            qui={dernier.camp === 'moi' ? 'Tu as' : 'L’ordinateur a'}
            type={dernier.type}
            mot={dernier.coup?.mot}
            position={dernier.coup && reference(dernier.coup.debut, dernier.coup.dir)}
            points={dernier.points}
            nbChanges={dernier.nbChanges}
          />
        )}
        {message && <div className="note note-centree ecart-neg">{message}</div>}
        <PanneauBas
          statut={
            <BarreStatut
              texte={
                <>
                  <NomJoueur nom="Toi" premier={moiPremier} /> <b>{moi}</b> · <b>{ia}</b>{' '}
                  <NomJoueur nom="Ordinateur" premier={!moiPremier} />
                </>
              }
              part={moi + ia ? moi / (moi + ia) : 0.5}
            />
          }
        >
          {partie.finie ? (
            <FinDePartie
              partie={partie}
              onRevanche={() => onRevanche(nouvellePartieIA(partie.niveau, Math.random() < 0.5 ? 'moi' : 'ia', undefined, undefined, partie.langue))}
              onQuitter={onQuitter}
            />
          ) : aMoi ? (
            <div className="actions dense">
              <button type="button" className="bouton-icone" onClick={edition.melanger} aria-label="Mélanger">
                <IconeMelanger />
              </button>
              <button type="button" className="bouton-icone" onClick={edition.rappeler} aria-label="Reprendre les lettres">
                <IconeRappeler />
              </button>
              <button type="button" className="bouton large" onClick={() => setChangement(true)}>
                Changer
              </button>
              <button
                type="button"
                className="bouton large"
                onClick={() => {
                  if (!lireReglages().confirmerPasse || confirm('Passer ton tour ?')) appliquer(passerIA(partie, 'moi'))
                }}
              >
                Passer
              </button>
              <button
                type="button"
                className="bouton principal large"
                disabled={!analyse?.valide}
                onClick={() => analyse?.coup && appliquer(jouerMotIA(partie, 'moi', analyse.coup))}
              >
                <IconeOk /> Jouer
              </button>
            </div>
          ) : (
            <div className="actions">
              <button type="button" className="bouton-icone" onClick={edition.melanger} aria-label="Mélanger">
                <IconeMelanger />
              </button>
            </div>
          )}
        </PanneauBas>
      </ColonneJeu>
      <TuileVolante glisse={edition.glisse} />
      <ChoixJoker ouvert={!!edition.etat.joker} onChoix={edition.choisirLettreJoker} />
      <Sac ouvert={feuilleSac} onFermer={() => setFeuilleSac(false)} lettres={nonVues} sac={partie.sac.length} adversaire="l’ordinateur" />
      <FeuilleVerifier mot={feuilleVerifier} onFermer={() => setFeuilleVerifier(null)} />
      <Changement
        ouvert={changement}
        chevalet={chevalet}
        sac={partie.sac.length}
        onFermer={() => setChangement(false)}
        onChanger={(lettres) => {
          setChangement(false)
          appliquer(changerIA(partie, 'moi', lettres))
        }}
      />

      <Feuille ouvert={historique} onFermer={() => setHistorique(false)}>
        <h3>Historique</h3>
        {partie.coups.length === 0 && <div className="note">Aucun coup pour l’instant.</div>}
        {partie.coups.some((c) => c.coup) && <div className="note">Touche un mot pour lire sa définition.</div>}
        <div className="liste">
          {[...partie.coups].reverse().map((c) => {
            const d = decrire(c)
            return (
              <div key={c.numero}>
                <div
                  className={'ligne' + (defOuverte === c.numero ? ' choisie' : '')}
                  style={{ cursor: d.coup ? 'pointer' : 'default' }}
                  onClick={() => d.coup && setDefOuverte(defOuverte === c.numero ? null : c.numero)}
                >
                  <span className="note" style={{ width: 22 }}>
                    {c.numero}
                  </span>
                  <div className="principal">
                    <div className="note">{NOM_CAMP[c.camp]}</div>
                    {d.coup ? (
                      <>
                        <Mot mot={d.coup.mot} />
                        <span className="ref">{reference(d.coup.debut, d.coup.dir)}</span>
                      </>
                    ) : (
                      <span>{c.type === 'change' ? `A changé ${c.nbChanges} lettre${(c.nbChanges ?? 0) > 1 ? 's' : ''}` : 'A passé'}</span>
                    )}
                  </div>
                  <span className="pts">{c.points}</span>
                </div>
                {defOuverte === c.numero && d.coup && <DefinitionMot mot={d.coup.mot.toUpperCase()} />}
              </div>
            )
          })}
        </div>
      </Feuille>

      <Feuille ouvert={feuilleIndices && aMoi} onFermer={() => setFeuilleIndices(false)}>
        <h3>Indices</h3>
        <p style={{ margin: 0 }} className="note">
          Chaque indice demandé est compté dans le résumé de la partie.
        </p>
        {top === null && <span className="note ecart-neg">Aucun mot possible avec ce chevalet : change des lettres ou passe.</span>}
        <div className="liste">
          {INDICES.map((i) =>
            reveles.includes(i) && top ? (
              <div className="ligne" key={i} style={{ cursor: 'default' }}>
                <div className="principal">
                  <span className="note">{NOM_INDICE[i]}</span>
                  <div style={{ fontWeight: 700 }}>{texteIndice(i, top)}</div>
                </div>
              </div>
            ) : (
              <button type="button" className="ligne" key={i} disabled={!top} onClick={() => onChange(demanderIndiceIA(partie, i))}>
                <div className="principal">
                  <div style={{ fontWeight: 700 }}>{NOM_INDICE[i]}</div>
                  <span className="note">{top === undefined ? 'Recherche du meilleur coup…' : 'Toucher pour révéler'}</span>
                </div>
              </button>
            ),
          )}
        </div>
        <button type="button" className="bouton principal" onClick={() => setFeuilleIndices(false)}>
          Continuer à chercher
        </button>
      </Feuille>

      <Feuille ouvert={menu} onFermer={() => setMenu(false)}>
        <h3>Partie en cours</h3>
        <p style={{ margin: 0 }} className="note">
          Contre <b>{profil.nom}</b>{mentionLangue(partie.langue)} · toi {moi}, ordinateur {ia} · sac : {nonVues.length} lettres
        </p>
        <p style={{ margin: 0 }} className="note">
          {dernierTour}
        </p>
        <button type="button" className="bouton principal" onClick={() => setMenu(false)}>
          Reprendre
        </button>
        <button
          type="button"
          className="bouton"
          disabled={!aMoi}
          onClick={() => {
            setMenu(false)
            setFeuilleIndices(true)
          }}
        >
          Indice{aMoi ? '' : ' (à ton tour)'}
        </button>
        <button
          type="button"
          className="bouton"
          disabled={!peutAnnuler(partie)}
          onClick={() => {
            setMenu(false)
            annuler()
          }}
        >
          Annuler mon dernier coup
        </button>
        <button type="button" className="bouton" onClick={onPause}>
          Mettre en pause
        </button>
        <button
          type="button"
          className="bouton danger"
          onClick={() => {
            setMenu(false)
            // Une partie où personne n'a joué disparaît ; sinon l'IA gagne et la partie reste dans l'historique.
            if (!partie.coups.length) {
              if (confirm('Abandonner cette partie qui n’a pas commencé ?')) {
                abandonnerPartieIA(partie)
                onQuitter()
              }
            } else if (confirm('Abandonner la partie ? L’ordinateur gagne.')) onChange(abandonnerIA(partie))
          }}
        >
          Abandonner la partie
        </button>
      </Feuille>
    </div>
  )
}

const signe = (n: number) => (n > 0 ? '+' + n : String(n))

function FinDePartie({ partie, onRevanche, onQuitter }: { partie: PartieIA; onRevanche: () => void; onQuitter: () => void }) {
  const f = partie.fin!
  const profil = PROFILS[partie.niveau]
  return (
    <>
      <ContenuPanneau>
        <b style={{ fontSize: 20 }}>{f.gagnant === 'moi' ? 'Tu as gagné !' : f.gagnant === 'ia' ? `${profil.nom} a gagné` : 'Égalité'}</b>
        <span className="note">
          {f.raison === 'abandon'
            ? 'Partie abandonnée.'
            : f.raison === 'passes'
              ? 'Six tours sans mot : chacun perd la valeur de ses lettres restantes'
              : 'Le sac est vide et un chevalet aussi : les lettres restantes changent de camp'}
          {f.raison !== 'abandon' && ` (toi ${signe(f.ajustements.moi)}, ordinateur ${signe(f.ajustements.ia)}).`}
        </span>
        <span className="note">
          Score final : toi {partie.scores.moi}, ordinateur {partie.scores.ia}
        </span>
        {aides(partie) && <span className="note">Aides : {aides(partie)}</span>}
      </ContenuPanneau>
      {partie.coups.length > 0 && (
        <div className="actions">
          <button type="button" className="bouton large" onClick={() => naviguer('solo/ia/analyse/' + encodeURIComponent(partie.id))}>
            Analyser la partie
          </button>
        </div>
      )}
      <div className="actions">
        <button type="button" className="bouton large" onClick={onQuitter}>
          Terminer
        </button>
        <button type="button" className="bouton principal large" onClick={onRevanche}>
          Revanche
        </button>
      </div>
    </>
  )
}
