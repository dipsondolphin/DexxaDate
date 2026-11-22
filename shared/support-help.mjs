import catalog from './support-help.json' with {type: 'json'};
import {direction, supportedLocale} from './i18n-core.mjs';

export const helpTopics = Object.keys(catalog.topics);
const fold = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

export function helpLabels(locale) {
  const language = supportedLocale(locale);
  return {
    ...catalog.labels.en,
    ...catalog.labels[language],
    topics: Object.fromEntries(helpTopics.map(topic => [
      topic, catalog.topics[topic][language] ?? catalog.topics[topic].en,
    ])),
  };
}

export function findHelpArticles(locale, query = '', topic = 'all') {
  const language = supportedLocale(locale);
  const terms = fold(query.slice(0, 120)).trim().split(/\s+/u).filter(Boolean);
  return catalog.articles.flatMap(article => {
    if (topic !== 'all' && topic !== article.topic) return [];
    const translation = article.translations[language];
    const lang = translation ? language : 'en';
    const content = translation ?? article.translations.en;
    const searchable = [...Object.values(article.translations).filter(
      value => value === content || value === article.translations.en
    ).flatMap(value => [value.title, value.keywords, ...value.steps]),
    catalog.topics[article.topic][language] ?? catalog.topics[article.topic].en];
    const index = fold(searchable.join(' '));
    if (!terms.every(term => index.includes(term))) return [];
    return [{id: article.id, topic: article.topic, title: content.title, steps: content.steps, lang, dir: direction(lang)}];
  });
}
