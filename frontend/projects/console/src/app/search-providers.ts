import { type KitSearchProvider, type KitSearchResult } from '@pico/pico-uikit';
import { ApiService, Project, t, until } from '@acme/shared';

/** The top bar lists this many projects per search. */
const SEARCH_LIMIT = '8';

/**
 * Projects, by name or slug, opened at the project's page. The list endpoint matches `q` against both, the same filter
 * the projects page uses, so a search for "ux-" finds "ux-demo project".
 */
export const projectSearch = (api: ApiService): KitSearchProvider => ({
  label: t('console.search.projects'),
  search: (q, signal) =>
    until(api.list<Project>('/projects', { q, limit: SEARCH_LIMIT }), signal).then((p) =>
      p.items.map((project): KitSearchResult => ({ id: project.id, title: project.name, detail: project.slug })),
    ),
});
