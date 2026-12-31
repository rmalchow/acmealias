import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';

// The name of a file is the address of its page.
export const collections = {
  public: defineCollection({ loader: glob({ pattern: '*.md', base: '../public', generateId: ({ entry }) => entry.replace(/\.md$/, '') }) }),
};
