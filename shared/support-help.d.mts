export type HelpArticle = {
  id: string;
  topic: string;
  title: string;
  steps: string[];
  lang: string;
  dir: string;
};
export const helpTopics: string[];
export function helpLabels(locale: string): {
  heading: string;
  search: string;
  topic: string;
  all: string;
  empty: string;
  contact: string;
  topics: Record<string,string>;
};
export function findHelpArticles(locale: string, query?: string, topic?: string): HelpArticle[];
