import { of } from 'rxjs';
import { vi } from 'vitest';
import { ApiService, type Project } from '@acme/shared';
import { projectSearch } from './search-providers';

describe('projectSearch', () => {
  it('asks the projects list for the query and maps each project to a result', async () => {
    const project = { id: 'p-1', name: 'ux-demo project', slug: 'ux-demo' } as Project;
    const list = vi.fn(() => of({ items: [project], total: 1 }));
    const provider = projectSearch({ list } as unknown as ApiService);

    const results = await provider.search('ux-', new AbortController().signal);

    expect(list).toHaveBeenCalledWith('/projects', { q: 'ux-', limit: '8' });
    expect(results).toEqual([{ id: 'p-1', title: 'ux-demo project', detail: 'ux-demo' }]);
  });
});
