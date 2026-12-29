# Family budget

A private budget for a couple with two salaries and two separate bank accounts. One plan, on both phones.

- **Now** shows what is left for food, transport and daily costs until the next salary, and what to do next. For an account with an overdraft it shows what you can still use, not the minus figure. It also says when each bank account was last brought up to date, and asks the other person if that is long ago. A bill stays in its list once it is paid, greyed out.
- **Budget** holds every item of the month, with what it really cost last time. It opens on the month that Now is about, so a change shows there at once. A first month whose salaries came in before its payday adds up from the day they came in, and keeps those salaries when their amounts change later. The next month opens by itself five days before its payday. Later months are there to look at until then, unless you choose to change one already. Each part of it, like Home or Transport, shows its share of the money in and what is paid so far. **Edit** changes its amounts and names, adds items and takes them out, for one month only or from that month on. Once-off costs, such as a car service, change the same way: each has its own month, and can come in monthly parts. Before you save a change, you see what it does to every goal.
- **Spending** lists every payment and where it belongs, for a pay month or for any dates you choose. If a balance does not match the payments, it says how much is missing.
- **Update** takes a payment by hand: the amount, the category and the balance after it. For an FNB account with an overdraft you can type “Available”, “Balance” or both, and the app works out what is really yours. It also reads a screenshot of the bank’s app: you check every payment, change its name, choose its category and save. And it reads monthly statements (PDF) from FNB and Capitec.
- **Loans** says what to do on the next payday: which instalments go off, what to pay extra, and which overdraft limit to ask the bank for. Below that, each debt has its own table down to nothing.
- **Goals** has one card for each goal, with how far it is and the date it is reached. A slider shows what spending more or less does to those dates.
- **Invest** keeps track of savings and investments. It says from which payday what goes in, what comes free once the debts are gone, and what it all can grow to. It only does arithmetic with the growth you type in. It gives no advice, and it cannot buy anything.

Everything hangs together. Change one amount, a limit or a date, and all tabs work with it at once.

## What is private, and how

Nothing in this repository is about a real family. The names and amounts in the demo and the tests are made up.

- The real figures live in a database that only answers to the two people in the family. The rules are in [supabase/migrations](supabase/migrations).
- Screenshots and statements are read on the phone itself. The picture or file never leaves it. Only the date, name, amount and category of each payment are saved, without card, account or phone numbers.
- The app never asks for a bank password, a card number or a PIN, and it cannot move money.
- The published app can only talk to its own database. The browser blocks everything else, also for the parts that read pictures and files.
- The database address and key in [src/data/client.ts](src/data/client.ts) are meant to be public. They say where the database is, not how to get in.

## Signing in

There are two logins, and their names are part of the app: **Hubby** for the FNB account and **Wifey** for the Capitec account. Everywhere else the app only speaks of the FNB account and the Capitec account. Each person chooses a password of at least 12 characters. No e-mail address is needed and no e-mail is ever sent. The names are at the top of [login.ts](supabase/functions/family/login.ts).

A login can only be made with a family code. The same code lets someone choose a new password. Whoever is signed in makes one under **Settings**, with their own password. It works once, within 24 hours. As long as it works, both see it on **Now**, and either of them can take it back.

Under **Security** each person can add:

- a **sign-in code**: six digits from an authenticator app, asked after the password on every new device;
- a **lock** on this device, opened with the face, finger or screen code the phone already has;
- a look at **where you are signed in**, with a button to sign out one device or all others.

**History** shows who changed what, and every sign-in. A change can be undone, unless something in it was changed again later. **Hide the amounts** under Settings shows dots instead of figures.

### Someone lost their phone

The other person makes a family code under **Settings**. With it, the one without a phone chooses a new password. That signs out every device they had, and takes the sign-in code off until it is set up again.

### Both of you are locked out

Open the project on [supabase.com](https://supabase.com/dashboard), choose **SQL Editor** and run this line. The answer is a new code.

```sql
select private.new_family_code((select id from public.households), 2, interval '24 hours');
```

That website and GitHub are the master keys to this app. Turn on two-step sign-in for both.

## If the app cannot reach the budget

A free Supabase project is put to sleep after about a week without use. Supabase sends the owner an e-mail first. Open the project on [supabase.com](https://supabase.com/dashboard) and choose **Resume project**. Nothing is lost.

## Changing the app

```bash
npm install
npm run dev      # then open http://localhost:5173/?demo for a made-up family
npm test
npm run build
```

Every push to `main` tests the app, builds it and publishes it to GitHub Pages.

Do not publish another website at the same address (the part before the first `/`). Sites that share an address can read each other’s logins.

The function in [supabase/functions/family](supabase/functions/family) handles family codes. It is deployed without Supabase's own login check, because people who join are not signed in yet: the code is their proof. It only answers the website named at the top of its [index.ts](supabase/functions/family/index.ts), so change that if the app moves.
