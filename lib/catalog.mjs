// Hand-curated snapshots for the explicitly marked local sample mode, never mixed with live results.
// TMDB's movie/TV ID namespaces are distinct. Legacy IDs below are exact migration aliases only.
const rows = [
  ['movie:410220', '溺水小刀', '溺れるナイフ', 2016, 'tt5108912', 'Drowning Love'],
  ['movie:456643', '相棒剧场版4', '相棒－劇場版IV－首都クライシス 人質は50万人！特命係 最後の決断', 2017, 'tt5738264', 'Aibou: The Movie IV'],
  ['movie:157336', '星际穿越', 'Interstellar', 2014, 'tt0816692', '星際穿越', '/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg'],
  ['movie:693134', '沙丘2', 'Dune: Part Two', 2024, 'tt15239678', '沙丘：第二部'],
  ['movie:129', '千与千寻', '千と千尋の神隠し', 2001, 'tt0245429', 'Spirited Away', '/39wmItIWsg5sZMyRUHLkWBcuVCM.jpg'],
  ['movie:120467', '布达佩斯大饭店', 'The Grand Budapest Hotel', 2014, 'tt2278388', '布達佩斯大飯店'],
  ['tv:95396', '人生切割术', 'Severance', 2022, 'tt11280740', '离职'],
  ['tv:1396', '绝命毒师', 'Breaking Bad', 2008, 'tt0903747', '絕命毒師'],
  ['movie:105', '回到未来', 'Back to the Future', 1985, 'tt0088763', '回到未來', '/fNOH9f1aA7XRTzl1sAOx9iF553Q.jpg'],
  ['movie:872585', '奥本海默', 'Oppenheimer', 2023, 'tt15398776', '奧本海默'],
  ['movie:27205', '盗梦空间', 'Inception', 2010, 'tt1375666', '全面启动'],
  ['movie:13', '阿甘正传', 'Forrest Gump', 1994, 'tt0109830', '阿甘正傳'],
];
const samples = rows.map(([movieKey, title, original, year, legacyId, alias, path]) => ({ movieKey, title, original, year, legacyId, alias,
  kind: movieKey.startsWith('tv:') ? 'series' : 'movie', poster: path ? `https://image.tmdb.org/t/p/w342${path}` : '' }));
export const byKey = new Map(samples.map(m => [m.movieKey, m]));
const normalize = s => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}]/gu, '');
export function sampleMatches(q) {
  const term = normalize(q); return term ? samples.filter(m => [m.title, m.original, m.alias].some(v => normalize(v).includes(term))) : [];
}
