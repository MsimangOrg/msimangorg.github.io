import type { ReactNode } from 'react';
import { fullDate } from '../lib/dates.ts';
import type { Goal } from '../lib/goals.ts';
import { compareMonths } from '../lib/labels.ts';
import { Icon, type IconName } from './kit.tsx';

function stateOf({ done, unknown, on, by, late }: Goal): [icon: IconName, tone: 'good' | 'warn' | 'soft', words: string] {
  if (done) return ['check', 'good', 'Done'];
  if (unknown) return ['info', 'soft', 'Fill in what is still owed, and the app works out the date'];
  if (on === null) return ['warn', 'warn', 'With this budget it does not get there'];
  const when = `${fullDate(on)}${by ? `, ${compareMonths(on, by)}` : ''}`;
  return late ? ['warn', 'warn', when] : ['check', 'good', when];
}

/** Whether a goal is going to be met, in one line. */
export function GoalState({ goal, more }: { goal: Goal; more?: ReactNode }) {
  const [icon, tone, words] = stateOf(goal);
  return (
    <p className={`state ${tone}`}>
      <Icon name={icon} size={20} />
      <span>{words}{more && <>. {more}</>}</span>
    </p>
  );
}
