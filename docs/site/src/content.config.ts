import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

// The name of a file is the address of its page: docs/public/<name>.md is /docs/<name>/. There is no front matter; the
// title is the first heading, and the menu is README.md (check.mjs). base is resolved against docs/site/.
export const collections = {
  public: defineCollection({ loader: glob({ pattern: '*.md', base: '../public', generateId: ({ entry }) => entry.replace(/\.md$/, '') }) }),
};
