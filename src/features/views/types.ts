import type { EngineContext } from '../../engine/context';
import type { FieldDef } from '../../engine/fields';
import type { RowModel } from '../../engine/pipeline';
import type { OrbitNode, SavedView, TaskRow, ViewConfig } from '../../lib/types';

export type ViewProps = {
  view: SavedView;
  config: ViewConfig;
  setConfig: (c: ViewConfig) => void;
  model: RowModel;
  /** Every loaded task in scope, before filtering. */
  tasks: TaskRow[];
  ctx: EngineContext;
  fields: FieldDef[];
  listIds: string[];
  node: OrbitNode | null;
  /** Where a task created in this view goes when no group says otherwise. */
  defaultListId: string | null;
  loading: boolean;
  canEdit: boolean;
};
