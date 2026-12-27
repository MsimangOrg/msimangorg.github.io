import { useEffect, useState, type ChangeEvent } from 'react';
import { useStore } from '../data/store.tsx';
import { closeReader, readPicture } from '../import/ocr.ts';
import { PasswordNeeded, readPdf } from '../import/pdf.ts';
import { readShot, saysSomething, type Shot } from '../import/screenshot.ts';
import { byAccount } from '../import/shots.ts';
import { readStatement } from '../import/statement.ts';
import { ReadError, type Statement } from '../import/types.ts';
import { dayOf, goodDate } from '../lib/dates.ts';
import { updatedWords } from '../lib/labels.ts';
import { accountsOf, lastUpdate } from '../lib/month.ts';
import { BalanceSheet } from '../ui/balance.tsx';
import { PaymentSheet } from '../ui/forms.tsx';
import { Field, Icon } from '../ui/kit.tsx';
import { OnceSheet } from '../ui/OnceSheet.tsx';
import { StatementReview } from './Review.tsx';
import { ShotReview } from './ShotReview.tsx';

type Step =
  | { at: 'choose' }
  | { at: 'reading'; words: string; /** How far it is, from 0 to 1. */ share?: number }
  | { at: 'password'; file: File; wrong: boolean }
  | { at: 'statement'; statement: Statement }
  | { at: 'shots'; shots: Shot[] }
  | { at: 'problem'; words: string };

const capital = (words: string) => words.replace(/^./, (c) => c.toUpperCase());
const isPdf = (file: File) => file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
/** The day a picture was made. Some phones hand over a copy that is brand new, and then it is today. */
const madeOn = (file: File, today: string): string => {
  const day = dayOf(new Date(file.lastModified).toISOString());
  return goodDate(day, today) ? day : today;
};

export function Add() {
  const { data, today } = useStore();
  const [step, setStep] = useState<Step>({ at: 'choose' });
  const [open, setOpen] = useState<{ is: 'payment' } | { is: 'once' } | { is: 'balance'; account: string } | null>(null);

  // The part that reads pictures takes a lot of memory, so it goes when you leave.
  useEffect(() => () => void closeReader(), []);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step.at, step.at === 'shots' && step.shots.length]);

  const problem = (error: unknown) => {
    if (!(error instanceof ReadError)) console.error(error);
    setStep({ at: 'problem', words: error instanceof ReadError ? error.message : 'Something went wrong while reading this file. Nothing was saved. Try again, or type the payments in.' });
  };

  const readFile = async (file: File, password?: string) => {
    setStep({ at: 'reading', words: 'Reading the statement…' });
    try {
      setStep({ at: 'statement', statement: readStatement(await readPdf(file, password)) });
    } catch (error) {
      if (error instanceof PasswordNeeded) setStep({ at: 'password', file, wrong: error.wrong });
      else problem(error);
    }
  };

  const readPictures = async (files: File[]) => {
    try {
      const shots: Shot[] = [];
      for (const [i, file] of files.entries()) {
        const words = files.length > 1 ? `Reading screenshot ${i + 1} of ${files.length}…` : 'Reading the screenshot…';
        setStep({ at: 'reading', words, share: 0 });
        const found = await readPicture(file, (share) => setStep({ at: 'reading', words, share }));
        shots.push(readShot(found, madeOn(file, today), accountsOf(data)));
      }
      const useful = shots.filter(saysSomething);
      if (!useful.length) throw new ReadError('No payment and no balance was found on this picture. In the bank’s app, open the list of payments, take a screenshot of the whole screen, and add that one.');
      setStep({ at: 'shots', shots: byAccount(useful, data) });
    } catch (error) {
      problem(error);
    }
  };

  const chosen = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])];
    e.target.value = '';
    if (!files.length) return;
    const pdf = files.find(isPdf);
    void (pdf ? readFile(pdf) : readPictures(files));
  };

  const restart = () => setStep({ at: 'choose' });

  return (
    <>
      <header className="band title-band">
        <div className="band-in">
          <div className="band-top"><h1>Update</h1></div>
          <p className="hero-more" style={{ marginTop: 0 }}>Bring in what happened, and the whole budget moves with it.</p>
        </div>
      </header>
      <main className="page narrow">
        {step.at === 'choose' && (
          <>
            <div className="ways">
              <button className="way" onClick={() => setOpen({ is: 'payment' })}>
                <Icon name="type" />
                <span><b>Type in a payment</b><span>What you paid, its category, and the balance after it.</span></span>
              </button>
              <div className="way">
                <Icon name="phone" />
                <span><b>Screenshot</b><span>The latest payments in the bank’s app. You check each name and category.</span></span>
                <input type="file" accept="image/*" multiple aria-label="Choose screenshots" onChange={chosen} />
              </div>
              {accountsOf(data).map((a) => (
                <button key={a} className="way" onClick={() => setOpen({ is: 'balance', account: a })}>
                  <Icon name="balance" />
                  <span><b>{a} balance</b><span>{capital(updatedWords(lastUpdate(data, a), today))}.</span></span>
                </button>
              ))}
              <button className="way" onClick={() => setOpen({ is: 'once' })}>
                <Icon name="once" />
                <span><b>Once-off cost</b><span>Something nobody planned for. See what it does to your loans before you save it.</span></span>
              </button>
              <div className="way">
                <Icon name="file" />
                <span><b>Bank statement</b><span>The PDF, after the 25th. It confirms what you typed and shows what is missing.</span></span>
                <input type="file" accept="application/pdf,.pdf" aria-label="Choose a bank statement" onChange={chosen} />
              </div>
            </div>
            <p className="small soft" style={{ margin: '18px 0' }}>
              Screenshots and statements are read on this device and never sent anywhere. Only the date, name, amount and category of each payment are saved, for the two of you.
            </p>
          </>
        )}

        {step.at === 'reading' && (
          <section className="section" role="status">
            <p className="lead">{step.words}</p>
            {step.share !== undefined && <progress value={step.share || undefined} max={1} />}
            <p className="soft">This happens on your device.{step.share !== undefined && ' The first screenshot takes a little longer.'}</p>
          </section>
        )}

        {step.at === 'password' && <Password key={String(step.wrong)} wrong={step.wrong} onDone={(password) => void readFile(step.file, password)} onCancel={restart} />}

        {step.at === 'problem' && (
          <section className="section">
            <div className="notice warn-box" role="alert"><Icon name="warn" /><p className="grow">{step.words}</p></div>
            <div className="actions"><button className="button" onClick={restart}>Choose something else</button></div>
          </section>
        )}

        {step.at === 'shots' && (
          <ShotReview
            key={step.shots.length}
            shot={step.shots[0]}
            more={step.shots.length > 1}
            onCancel={restart}
            onDone={() => (step.shots.length > 1 ? setStep({ at: 'shots', shots: step.shots.slice(1) }) : (location.hash = '#/now'))}
          />
        )}
        {step.at === 'statement' && <StatementReview statement={step.statement} onCancel={restart} onDone={() => (location.hash = '#/now')} />}
      </main>
      {open?.is === 'payment' && <PaymentSheet onClose={() => setOpen(null)} />}
      {open?.is === 'once' && <OnceSheet onClose={() => setOpen(null)} />}
      {open?.is === 'balance' && <BalanceSheet account={open.account} onClose={() => setOpen(null)} />}
    </>
  );
}

function Password({ wrong, onDone, onCancel }: { wrong: boolean; onDone: (password: string) => void; onCancel: () => void }) {
  const [password, setPassword] = useState('');
  return (
    <section className="section">
      <h2>This statement is locked</h2>
      <p className="soft">Banks lock the PDFs they send. The password is used here on your device to open it, and is not kept.</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (password) onDone(password);
        }}
      >
        <Field label="Password for the PDF" bad={wrong ? 'That password did not open it. Try again.' : null} hint="Often your ID number. The bank’s e-mail says which.">
          <input type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <div className="actions">
          <button type="button" className="button quiet" onClick={onCancel}>Cancel</button>
          <button className="button">Open it</button>
        </div>
      </form>
    </section>
  );
}
