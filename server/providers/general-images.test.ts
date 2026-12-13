import { expect, it } from 'vitest'
import { WEAK_SCORE, generalScore, offThemeWord, rankGeneral, rankVideos, searchWords, titleCovers,
  usableShape, videoScore, shortJapanese,
} from './general-images'


const candidate = (title: string, url: string, sourceUrl = 'https://example.com/page') => ({ title, url, sourceUrl })

it('takes words out of a Japanese instruction, and ignores how it asks to be drawn', () => {
  expect(searchWords('\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f\u3084\u75c5\u9662\u306e\u5916\u89b3\u5199\u771f')).toEqual([
    ['\u9ad8\u77e5\u770c', '\u9ad8\u77e5'],
    ['\u8857\u4e26'],
    ['\u75c5\u9662'],
    ['\u5916\u89b3'],
  ])
  expect(searchWords('\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc a Tokyo Tower')).toEqual([
    ['\u30ab\u30f3\u30d4\u30ed\u30d0\u30af\u30bf\u30fc'],
    ['tokyo'],
    ['tower'],
  ])
})

it('needs every word that decides the object', () => {
  const words = searchWords('white mug')
  expect(titleCovers('White ceramic mug on a desk', words)).toBe(true)
  expect(titleCovers('Black coffee mug', words)).toBe(false)
  expect(titleCovers('WHITE MUG', words)).toBe(true)
})

it('rejects a title about a different thing, unless the theme says it too', () => {
  const pot = 'Mesa Verde black-on-white mug, 1200-1300 AD, ceramic'
  expect(offThemeWord(pot, '\u767d\u3044\u30de\u30b0\u30ab\u30c3\u30d7')).toBe('AD')
  expect(offThemeWord(pot, '\u53e4\u4ee3\u306e\u571f\u5668\u3092\u7d39\u4ecb\u3059\u308b\u52d5\u753b')).toBeUndefined()
  expect(offThemeWord(`A mug shot hangs on a white wall`, '\u767d\u3044\u30de\u30b0\u30ab\u30c3\u30d7')).toBe('mug shot')
  expect(offThemeWord('White ceramic mug on a desk', '\u767d\u3044\u30de\u30b0\u30ab\u30c3\u30d7')).toBeUndefined()
})

it('ranks a Japanese candidate that names the subject above one that does not', () => {
  const list = [
    candidate('\u30d0\u30f3\u30b0\u30e9\u30c7\u30b7\u30e5\u306e\u30ea\u30be\u30fc\u30c8\u7279\u96c6', 'https://example.com/resort.jpg'),
    candidate('\u9ad8\u77e5\u770c\u306e\u75c5\u9662\u306e\u5916\u89b3', 'https://example.com/hospital.jpg'),
  ]
  const ranked = rankGeneral(list, '\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f\u3084\u75c5\u9662\u306e\u5916\u89b3\u5199\u771f')
  expect(ranked[0].item.title).toBe('\u9ad8\u77e5\u770c\u306e\u75c5\u9662\u306e\u5916\u89b3')
  expect(ranked[0].rank).toBe(2)
  expect(ranked[1].score).toBe(0)
})

it('refuses the Kochi tourism collage that this fallback actually chose', () => {
  const collage = candidate(
    '\u9ad8\u77e5\u89b3\u5149\u30ea\u30ab\u30d0\u30ea\u30fc\u30ad\u30e3\u30f3\u30da\u30fc\u30f3｜GOOD TRIP EXPRESS',
    'https://www.good-trip-ex.com/wp/wp-content/uploads/kouchi.jpg',
    'https://www.good-trip-ex.com/kouchi-recovery/',
  )
  const words = searchWords('\u9ad8\u77e5\u770c\u306e\u8857\u4e26\u307f\u3084\u75c5\u9662\u306e\u5916\u89b3\u5199\u771f')
  expect(generalScore(collage, words)).toBeLessThan(WEAK_SCORE)
  expect(generalScore(candidate('\u9ad8\u77e5\u306e\u753a\u4e26\u307f', 'https://example.com/kochi.jpg'), words)).toBeGreaterThanOrEqual(WEAK_SCORE)
  expect(generalScore(candidate('\u6e05\u3089\u304b\u3067\u7f8e\u3057\u3044\u81ea\u7136\u666f\u89b3\u304c\u9b45\u529b！\u9ad8\u77e5\u306e\u53b3\u9078\u89b3\u5149\u30b9\u30dd\u30c3\u30c89\u9078 | GOOD LUCK TRIP', 'https://www.gltjp.com/img/a.jpg'), words)).toBeLessThan(WEAK_SCORE)
})

it('lowers banners, logos and diagrams by what their title and file name say', () => {
  const words = searchWords('\u539a\u751f\u52b4\u50cd\u7701\u306e\u770b\u677f')
  const plain = generalScore(candidate('\u539a\u751f\u52b4\u50cd\u7701\u306e\u770b\u677f', 'https://example.com/photo.jpg'), words)
  expect(plain).toBe(1)
  expect(generalScore(candidate('\u539a\u751f\u52b4\u50cd\u7701\u306e\u770b\u677f', 'https://example.com/bnr_top.jpg'), words)).toBeLessThan(plain)
  expect(generalScore(candidate('\u539a\u751f\u52b4\u50cd\u7701\u306e\u770b\u677f \u307e\u3068\u3081', 'https://example.com/photo.jpg'), words)).toBeLessThan(plain)
  expect(generalScore(candidate('\u539a\u751f\u52b4\u50cd\u7701\u306e\u770b\u677f', 'https://example.com/photo.png'), words)).toBe(0.5)
})

it('keeps only shapes a 9:16 frame can still show something of', () => {
  expect(usableShape(1600, 2400)).toBe(true)
  expect(usableShape(1920, 1080)).toBe(true)
  expect(usableShape(3000, 1000)).toBe(false)
  expect(usableShape(800, 2600)).toBe(false)
  expect(usableShape(0, 100)).toBe(false)
})

it('measures a video by how much of the search phrase its title echoes', () => {
  expect(videoScore('\u9d8f\u305f\u305f\u304d\u306e\u4f5c\u308a\u65b9', '\u9d8f\u305f\u305f\u304d \u4f5c\u308a\u65b9')).toBe(1)
  expect(videoScore('\u9d8f\u305f\u305f\u304d\u306e\u4f5c\u308a\u65b9', '\u9d8f\u8089 \u6e6f\u5f15\u304d \u305f\u305f\u304d \u8abf\u7406')).toBeGreaterThan(WEAK_SCORE)
  expect(videoScore('【\u590f\u30d0\u30c6\u9632\u6b62】\u306b\u3082\u3044\u3044【\u3080\u306d\u8089\u30bf\u30bf\u30ad】\u30b5\u30c3\u30d1\u30ea', '\u9d8f\u8089 \u6e6f\u5f15\u304d \u305f\u305f\u304d \u8abf\u7406')).toBeGreaterThan(WEAK_SCORE)
  expect(videoScore('\u8840\u888b\u4eba\u751f\u306f\u3082\u3046\u7d42\u308f\u308a\u3060！ \u5927\u5b66\u751f\u306e\u9b42\u304c\u53e4\u4ee3\u306e\u9577\u7537\u306b\u5bbf\u3063\u305f', '\u9d8f\u8089 \u6e6f\u5f15\u304d \u305f\u305f\u304d \u8abf\u7406')).toBe(0)
  expect(videoScore('\u4f55\u3067\u3082\u3044\u3044', 'A B')).toBe(1)
})

it('puts the videos that echo the phrase first', () => {
  const ranked = rankVideos(
    [{ title: '\u8840\u888b\u4eba\u751f\u306f\u3082\u3046\u7d42\u308f\u308a\u3060！' }, { title: '\u9d8f\u305f\u305f\u304d\u306e\u4f5c\u308a\u65b9' }],
    '\u9d8f\u305f\u305f\u304d \u4f5c\u308a\u65b9',
  )
  expect(ranked[0]).toMatchObject({ item: { title: '\u9d8f\u305f\u305f\u304d\u306e\u4f5c\u308a\u65b9' }, score: 1, rank: 2 })
  expect(ranked[1].score).toBe(0)
})

it('boils a scene instruction down to something worth typing into YouTube', () => {
  const short = shortJapanese('\u30b9\u30de\u30fc\u30c8\u30d5\u30a9\u30f3\u3092\u5145\u96fb\u30b1\u30fc\u30d6\u30eb\u306b\u3064\u306a\u3044\u3067\u3044\u308b\u69d8\u5b50\u3092\u5927\u304d\u304f\u5199\u3057\u305f\u5199\u771f')
  expect(short).not.toContain('\u5199\u771f')
  expect(short).not.toContain('\u69d8\u5b50')
  expect(short).toContain('\u5145\u96fb')
  expect(short.split(' ')).toHaveLength(3)
  expect(videoScore('Anker \u306e\u30e2\u30d0\u30a4\u30eb\u30d0\u30c3\u30c6\u30ea\u30fc\u3067\u30b9\u30de\u30db\u3078\u306e\u5145\u96fb\u306e\u69d8\u5b50', short))
    .toBeGreaterThan(videoScore('Anker \u306e\u30e2\u30d0\u30a4\u30eb\u30d0\u30c3\u30c6\u30ea\u30fc\u3067\u30b9\u30de\u30db\u3078\u306e\u5145\u96fb\u306e\u69d8\u5b50', '\u30b9\u30de\u30fc\u30c8\u30d5\u30a9\u30f3\u3092\u5145\u96fb\u30b1\u30fc\u30d6\u30eb\u306b\u3064\u306a\u3044\u3067\u3044\u308b\u69d8\u5b50\u3092\u5927\u304d\u304f\u5199\u3057\u305f\u5199\u771f'))
  expect(shortJapanese('a photo')).toBe('')
})
