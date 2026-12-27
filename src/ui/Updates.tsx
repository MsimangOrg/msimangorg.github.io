import { useStore } from '../data/store.tsx';
import { daysBetween, longDate } from '../lib/dates.ts';
import { accountName, updatedWords } from '../lib/labels.ts';
import { accountsOf, lastUpdate } from '../lib/month.ts';
import { Icon } from './kit.tsx';

/** When each bank account was last brought up to date, and a way to ask the other person for it. */
export function Updates({ onUpdate }: { onUpdate: (account: string) => void }) {
  const { data, me, today, say } = useStore();

  /** Opens the phone's own share menu, for WhatsApp or an SMS. No figures go with it. */
  const ask = async (account: string, on: string | undefined) => {
    const text = `Please update the ${accountName(account)} in our budget app.${on ? ` It was last updated on ${longDate(on)}.` : ''}`;
    try {
      if (navigator.share) return await navigator.share({ text });
      await navigator.clipboard.writeText(text);
      say('Message copied. Paste it in WhatsApp or an SMS.');
    } catch (error) {
      if (!(error instanceof Error && error.name === 'AbortError')) say(`Could not open your messages. Ask for the ${account} payments yourself.`, true);
    }
  };

  return (
    <ul className="updates">
      {accountsOf(data).map((account) => {
        const last = lastUpdate(data, account);
        const days = last ? daysBetween(last.on, today) : 99;
        const other = data.members.some((m) => m.account === account && m.user_id !== me.user_id);
        return (
          <li key={account}>
            <Icon name={days < 2 ? 'check' : 'warn'} size={20} className={days < 1 ? 'good' : days < 2 ? '' : 'warn'} />
            <span className="grow"><b>{accountName(account)}</b> {updatedWords(last, today)}</span>
            {days > 0 && (
              other
                ? <button className="link" onClick={() => void ask(account, last?.on)}>Ask for it</button>
                : <button className="link" onClick={() => onUpdate(account)}>Update</button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
