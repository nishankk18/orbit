/**
 * Everything field editors need (statuses per list, people, tags per space, groups per list, the
 * viewer's zone), computed once for the workspace and shared through context.
 */
import { createContext, useContext, useEffect, useMemo, type ReactNode } from 'react';

import { useViewerTz } from '../../data/engine';
import { createTag } from '../../data/structure';
import { permOn, spaceOf, statusesFor, useGrants, useGroups, usePeople, useStatuses, useTags, useTree, useWs, type Tree } from '../../data/workspace';
import type { ListGroup, Profile, Status, Tag, WorkspaceRole } from '../../lib/types';
import { SWATCHES } from '../../ui/misc';
import { setViewerTimeZone } from '../../lib/dates';

export type FieldEnv = {
  wsId: string;
  slug: string;
  prefix: string;
  me: string;
  role: WorkspaceRole;
  tz: string;
  weekStart: number;
  tree: Tree;
  people: Profile[];
  peopleById: Map<string, Profile>;
  statusesForList(listId: string): Status[];
  statusById: Map<string, Status>;
  tagsForList(listId: string): Tag[];
  tagById: Map<string, Tag>;
  groupsForList(listId: string): ListGroup[];
  createTagIn(listId: string, name: string): Promise<string | null>;
  canEdit: boolean;
  /** My permission on a node: 1 view, 2 comment, 3 edit, 4 full. */
  perm(nodeId: string | null | undefined): number;
};

const Ctx = createContext<FieldEnv | null>(null);

export function FieldEnvProvider({ children }: { children: ReactNode }) {
  const { workspace, me, role } = useWs();
  const ws = workspace.id;
  const tree = useTree(ws);
  const statuses = useStatuses(ws).data;
  const people = usePeople(ws);
  const tags = useTags(ws).data;
  const groups = useGroups(ws).data;
  const grants = useGrants(ws).data;
  const { tz, weekStart } = useViewerTz();
  useEffect(() => setViewerTimeZone(tz), [tz]);

  const value = useMemo<FieldEnv>(() => {
    const statusCache = new Map<string, Status[]>();
    const profiles = people.map((p) => p.profile);
    return {
      wsId: ws,
      slug: workspace.slug,
      prefix: workspace.task_prefix,
      me,
      role,
      tz,
      weekStart,
      tree,
      people: profiles,
      peopleById: new Map(profiles.map((p) => [p.id, p])),
      statusById: new Map((statuses ?? []).map((s) => [s.id, s])),
      statusesForList(listId) {
        let hit = statusCache.get(listId);
        if (!hit) {
          hit = statusesFor(listId, tree, statuses ?? []);
          statusCache.set(listId, hit);
        }
        return hit;
      },
      tagById: new Map((tags ?? []).map((t) => [t.id, t])),
      tagsForList(listId) {
        const space = spaceOf(tree, listId);
        return (tags ?? []).filter((t) => t.space_id === space?.id);
      },
      groupsForList(listId) {
        return (groups ?? []).filter((g) => g.list_id === listId);
      },
      async createTagIn(listId, name) {
        const space = spaceOf(tree, listId);
        if (!space) return null;
        return createTag(ws, space.id, name, SWATCHES[Math.floor(Math.random() * SWATCHES.length)]!);
      },
      canEdit: role !== 'guest',
      perm(nodeId) {
        return permOn(nodeId, { role, me }, tree, grants ?? []);
      },
    };
  }, [ws, workspace.slug, workspace.task_prefix, me, role, tz, weekStart, tree, people, statuses, tags, groups, grants]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useFieldEnv(): FieldEnv {
  const v = useContext(Ctx);
  if (!v) throw new Error('useFieldEnv() outside FieldEnvProvider');
  return v;
}
