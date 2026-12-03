import { Sparkles } from 'lucide-react';

import { Button } from '../../ui/Button';
import { useAiDialogs } from './AiDialogs';

/** The empty list's way past a blank page: describe the goal, pick from suggested tasks. */
export function PlanWithAiButton({ listId }: { listId: string }) {
  return (
    <Button size="sm" variant="ghost" icon={<Sparkles size={13} className="text-accent" />} onClick={() => useAiDialogs.getState().show({ type: 'plan', listId })}>
      Plan with AI
    </Button>
  );
}
