import { describe, expect, it } from 'vitest'
import { index } from '../jeu/plateau'
import type { CoupMulti } from './donnees'
import { statsMots, type PartieMots } from './statsMots'

const JOUR = 24 * 3600 * 1000
const MAINTENANT = 1000 * JOUR

/** Un coup posant `lettres` sur la ligne `ligne` à partir de la colonne `colonne`. */
function mot(n: number, uid: string, lettres: string, points: number, mots?: string[], ligne = 7, colonne = 7): CoupMulti {
  return {
    n,
    uid,
    type: 'mot',
    mot: lettres,
    mots,
    points,
    poses: [...lettres].map((lettre, i) => ({ pos: index(ligne, colonne + i), lettre })),
  }
}

function partie(code: string, date: number, coups: CoupMulti[], pseudos: Record<string, string> = { moi: 'Moi', mamie: 'Mamie' }): PartieMots {
  return { code, date, pseudos, coups }
}

describe('statistiques des mots', () => {
  const parties = [
    partie('A', MAINTENANT - 60 * JOUR, [
      mot(1, 'moi', 'KIWI', 40),
      mot(2, 'mamie', 'ZOO', 30),
      mot(3, 'moi', 'TORSADe', 70),
      { n: 4, uid: 'mamie', type: 'passe', points: 0 },
      mot(5, 'moi', 'KIWI', 20, ['KIWI', 'KA', 'IL']),
    ]),
    partie('B', MAINTENANT - 5 * JOUR, [mot(1, 'moi', 'OXYDE', 50), mot(2, 'paul', 'ENTRAIN', 80)], { moi: 'Moi', paul: 'Paul' }),
  ]
  const [moi, ...autres] = statsMots(parties, 'moi', MAINTENANT)

  it('donne moi d’abord, puis chaque adversaire sur nos parties ensemble', () => {
    expect(moi.uid).toBe('moi')
    expect(autres.map((s) => s.pseudo)).toEqual(['Mamie', 'Paul'])
    expect(moi.parties).toBe(2)
    expect(autres[0].parties).toBe(1)
  })

  it('compte les mots posés, les mots différents et les points par coup (passes et échanges ignorés)', () => {
    expect(moi.mots).toBe(4)
    expect(moi.differents).toBe(3)
    expect(moi.pointsParCoup).toBe((40 + 70 + 20 + 50) / 4)
    expect(autres[0].mots).toBe(1)
  })

  it('retient les records', () => {
    expect(moi.record?.mot).toBe('TORSADe')
    expect(moi.plusBeauScrabble?.mot).toBe('TORSADe')
    expect(moi.plusLong?.mot).toBe('TORSADe')
    expect(moi.plusDeMots?.mots).toEqual(['KIWI', 'KA', 'IL'])
    expect(autres[1].plusBeauScrabble?.contre).toBe('Moi')
    // Un seul mot formé à chaque coup : pas de record « le plus de mots ».
    expect(autres[0].plusDeMots).toBeNull()
  })

  it('liste les scrabbles et le meilleur coup des 30 derniers jours', () => {
    expect(moi.scrabbles.map((c) => c.mot)).toEqual(['TORSADe'])
    expect(moi.scrabblesMaxPartie).toBe(1)
    expect(moi.duMois?.mot).toBe('OXYDE')
    expect(autres[0].duMois).toBeNull()
  })

  it('compte les mots fétiches et les longueurs', () => {
    expect(moi.fetiches).toEqual([{ mot: 'KIWI', fois: 2 }])
    expect(moi.longueurs[4 - 2]).toBe(2)
    expect(moi.longueurs[7 - 2]).toBe(1)
  })

  it('suit les lettres chères, les jokers et les cases', () => {
    const k = moi.lettresCheres.find((l) => l.lettre === 'K')
    expect(k).toMatchObject({ fois: 2, pointsMoyens: 30 })
    expect(moi.lettresCheres.map((l) => l.lettre)).toEqual(['K', 'W', 'X', 'Y'])
    expect(moi.jokers).toEqual({ nombre: 1, pointsMoyens: 70, lettre: 'E' })
    // Tous les mots de l'exemple partent de H8 (le centre).
    expect(moi.cases[index(7, 7)]).toBe(4)
  })

  it('compte une lettre chère posée sur une case lettre compte triple', () => {
    // B6 est une case « lettre compte triple ».
    const [s] = statsMots([partie('C', MAINTENANT, [mot(1, 'moi', 'ZA', 22, undefined, 1, 5)])], 'moi', MAINTENANT)
    expect(s.lettresCheres).toEqual([{ lettre: 'Z', fois: 1, surLT: 1, pointsMoyens: 22 }])
  })
})
