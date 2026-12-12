import Link from 'next/link';
import type { Metadata } from 'next';
import { LegalPage, Section, ExternalLink } from '@/components/legal/section';

export const metadata: Metadata = {
  title: 'Privacy Policy',
  description:
    'How Bills in Congress collects, uses, and protects your data — in plain English: what we keep when you browse, sign in, or ask a question.',
  alternates: { canonical: '/privacy' },
};

const LAST_UPDATED = 'December 11, 2026';

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy Policy"
      standfirst={
        <>
          We run this site to make Congress easier to read — not to collect
          data about you. This page explains, in plain English, exactly what
          we collect, why we collect it, and what we will never do with it.
        </>
      }
      lastUpdated={LAST_UPDATED}
      summaryTitle="We collect as little as possible, and we never sell it."
      summary={summary}
      summaryNote={
        <>
          Questions? Email{' '}
          <a
            href="mailto:hi@billsincongress.com"
            className="link focus-ring rounded-xs"
          >
            hi@billsincongress.com
          </a>
          . See also our{' '}
          <Link
            href="/terms"
            className="link focus-ring rounded-xs"
          >
            Terms of Service
          </Link>
          .
        </>
      }
    >
      <Section number={1} title="Who we are">
        <p>
          Bills in Congress (billsincongress.com) is an independent,
          open-source, public-interest project operated by OffGrid LLC, a
          Maryland limited liability company. It is not affiliated with the United States government.
          The legislative data we publish comes from the official{' '}
          <ExternalLink href="https://api.congress.gov">
            Congress.gov API
          </ExternalLink>{' '}
          and is in the public domain. Members&rsquo; official social media
          accounts are suggested by the volunteer{' '}
          <ExternalLink href="https://unitedstates.github.io/congress-legislators/">
            congress-legislators
          </ExternalLink>{' '}
          project, also in the public domain, plus a few corrections we
          checked against members&rsquo; own sites and send back to that
          project, and shown only when the
          member&rsquo;s own .house.gov or .senate.gov website links them.
          In this policy, &ldquo;we&rdquo;
          and &ldquo;us&rdquo; refer to the project and OffGrid LLC.
        </p>
      </Section>


      <Section number={2} title="What we collect when you just browse">
        <p>
          You can read every bill on this site without creating an
          account. While you browse, we collect usage analytics through{' '}
          <ExternalLink href="https://posthog.com">PostHog</ExternalLink>
          : the pages you visit, the links and buttons you click, your
          browser and device type, the site that referred you, page
          performance measurements, and any errors the site throws. Our
          analytics also include session replay — a reconstruction of how
          a page was used (clicks, scrolling, navigation) that helps us
          find confusing design and bugs. Replay hides what you type into
          form fields, and if you have an account it hides your name, email
          address and profile photo wherever the site shows them.
          When we test two versions of a page against each other, PostHog
          also picks which one you see, using the same anonymous ID it
          gives your browser, and records which version that was.
        </p>
        <p>
          Some of what you type is included in that analytics data. When
          you ask the assistant a question, we record the full text of
          your question (see section 3). If you ask about a list of bills
          you have narrowed with a title search, the words you searched
          for are also recorded, as part of the description of that list
          sent along with your question.
        </p>
        <p>
          Searches and filters on the bills list are also recorded,
          through the page address. When you search the bills list, use
          the site search, or open &ldquo;See all matching bills&rdquo;
          under the home page&rsquo;s question box, the words you
          searched for become part of the address of the page you land
          on (for example, <code>/bills?title=farm</code>), and the same
          is true of every filter you pick, including sponsor names. Our
          analytics records the full address of every page you view, so
          your search words and filter choices reach PostHog that way,
          and session replay shows them wherever the page repeats them.
          The suggestions that appear as you type in the home page&rsquo;s
          question box record only how many characters you typed, unless
          you go on to ask it as a question or open &ldquo;See all
          matching bills&rdquo;.
        </p>
        <p>
          On bill pages and member pages we record a few clicks by name:
          opening a member&rsquo;s page from a bill, opening one of a
          member&rsquo;s official accounts or their website, showing
          all of a bill&rsquo;s cosponsors, and following one of the
          suggested bills or lists on a bill page. Each records the bill or member
          involved, where on the page you clicked and, for an account,
          which one (X, Facebook, Instagram, YouTube or the member&rsquo;s
          website). They carry nothing else about you.
        </p>
        <p>
          A member&rsquo;s accounts open X, Facebook, Instagram, YouTube or
          the member&rsquo;s own website in a new tab. Those sites are not
          ours, and what they collect when you arrive is governed by their
          own privacy policies. The link adds nothing that identifies you,
          and it does not tell them which page of ours you came from.
        </p>
        <p>
          Feedback you send is recorded there too. The Feedback button
          sends what you write, whether it is an issue or an idea, and the
          page you were on, linked to that visit&rsquo;s session replay. If
          you attach a picture, your browser first shrinks it and strips
          its hidden details (such as a photo&rsquo;s location), then we
          store it in our database under a long random link and delete it
          after 180 days. The link is unlisted, not private: anyone who has
          it can open the picture, so leave out anything personal. On your
          third page of a visit we may also ask, once, whether you found
          what you were looking for; your answer, and anything you type
          about what was missing, is recorded the same way. None of this
          asks for your name or email.
        </p>
        <p>
          If you are a teacher and fill in the form on our For teachers
          page, we store your email address and school name in our
          database, with your answers, so we can write to you about class
          tools. They are not sent to our analytics, they are hidden in
          session replay, and they are not shared. Our analytics record only
          the multiple-choice answers. Email hi@billsincongress.com and we
          will delete yours. The form is for adults; students are never asked
          to type anything.
        </p>
        <p>
          Your IP address is processed by our hosting provider
          (Cloudflare) to deliver the site and protect it from abuse, and
          by our analytics provider to estimate an approximate, city-level
          location. We do not store IP addresses in our own database.
        </p>
      </Section>


      <Section number={3} title="The AI assistant">
        <p>
          When you ask a question, your question — together with the public
          bill information the assistant looked up to answer it (title,
          sponsor, status, official summary) — is sent to Anthropic, whose
          Claude models write the answer. We call Anthropic directly, on our
          own account, and every request asks for it to run on servers in
          the United States. Anthropic does not use your question to train
          models and deletes it within 30 days. If Claude cannot answer, the
          question goes through{' '}
          <ExternalLink href="https://openrouter.ai">
            OpenRouter
          </ExternalLink>
          {' '}to a backup model, routed only to providers in the United
          States that do not retain it or train on it. Anthropic, OpenRouter
          and the backup provider receive your question text but not your
          name or email address.
        </p>
        <p>
          If you are signed in, your conversations are saved to your
          account so you can return to them, and they are listed only to
          you. You can delete any single conversation, or all of them,
          from the history list in the ask panel.
        </p>
        <p>
          If you are not signed in, your conversation is never stored on
          our servers (it still reaches our analytics, as described below) — it lives in your browser and disappears when you
          close the tab. To be exact: each question is sent to our server
          along with the conversation so far, so the assistant can follow
          the thread, but none of it is written to our database. The table
          that holds saved conversations requires an account, so an
          anonymous one cannot be recorded even by mistake.
        </p>
        <p>
          If our own records cannot answer your question, the assistant
          may look the answer up on the web. When that happens we send a
          rewritten, neutral search phrase — not your question in your own
          words — to Anthropic, whose web search tool runs the search, and
          the answer shows you exactly which parts did not come from our
          database. If that search fails, the phrase goes through OpenRouter
          to our backup search provider, Exa, instead. Anthropic keeps the
          search phrase like the rest of a request (up to 30 days, never
          used for training), and the backup model&rsquo;s no-retention
          requirement does not extend to Exa, which is why we rewrite the
          query rather than forwarding it.
        </p>
        <p>
          The full text of every question you ask is also sent to our
          analytics provider, PostHog, so we can understand what people
          want to know about legislation. Unlike the AI providers above,
          PostHog keeps it under its standard retention (see section 8),
          and if you are signed in it is linked to your account.
        </p>
        <p>
          We also record each answer in PostHog so we can find and fix
          wrong ones: your question, the conversation so far, the public
          records the assistant looked up, and the answer it gave, along
          with how long it took and what it cost. This happens whether or
          not you are signed in. PostHog deletes the text of these records
          after 30 days and keeps only the counts and timings. If an answer
          turns out to be wrong, we may keep a copy of that one
          conversation for longer, to test the fix against. Signed out, the
          conversation is still never written to our own database.
        </p>
        <p>
          Each answer also leaves one short log entry in PostHog: whether it
          was answered or failed, how long it took, and which bill page it
          was asked on, linked to your visit&rsquo;s session replay. It holds
          no question or answer text, and PostHog deletes it after 14 days.
        </p>
        <p>
          Under each answer we ask whether it was right. If you tap
          &ldquo;No&rdquo;, we send PostHog your question (and the one
          before it, if it was a follow-up) together with the answer you
          were shown and the sources it cited, so we can check it against
          the records and fix what went wrong. If you tap &ldquo;Yes&rdquo;,
          we record only that you did. You never have to answer.
        </p>
        <p>
          To delete your whole account, email us at{' '}
          <ExternalLink href="mailto:hi@billsincongress.com">
            hi@billsincongress.com
          </ExternalLink>{' '}
          and we will remove it.
        </p>
      </Section>


      <Section number={4} title="If you create an account">
        <p>
          Creating an account is optional. If you sign up with email and
          password, we store your email address, a one-way encrypted
          (hashed) version of your password — we never store or see the
          password itself — and whether your email has been verified. If
          you sign in with Google, we receive your name, email address,
          and profile picture from Google; we never see your Google
          password.
        </p>
        <p>
          You can add a profile photo. It is cropped and shrunk in your
          browser to a small square before it is sent, so the original
          file never leaves your device, and only that small copy is
          stored with your account. Its address is given only to you,
          though anyone who had that exact address could open it, as with
          most profile pictures. Replacing or removing it deletes the
          stored copy. If you signed in with Google, your Google profile
          picture is shown until you upload your own or remove it.
        </p>
        <p>
          While you use your account, we also store the things you do
          with it: the bills you save and your bill-chat history. Once
          you are signed in, our analytics link your activity to your
          account (including your email address and name) so we can understand the
          journey from first visit to sign-up. We send email for three
          reasons only: account emails (sign-up verification and
          password-reset codes),
          notices when your Pro plan starts, changes or ends,
          and bill alerts you have turned on yourself. All of them go
          through PostHog, the same provider that runs our analytics.
          Payment receipts come from Stripe. To
          deliver one, PostHog receives your email address and the
          message, keeps a record of the send (including the code, which
          expires after 15 minutes) for troubleshooting, and records
          whether it was delivered or bounced. These
          emails contain no tracking pixels or tracked links. We do not
          send marketing email or newsletters.
        </p>
        <p>
          Reading the site is free. If you subscribe to Pro, the one paid
          plan, payment is handled by{' '}
          <ExternalLink href="https://stripe.com/privacy">Stripe</ExternalLink>:
          your card details go to Stripe and never reach our servers. When
          you start checkout we give Stripe your email address and name, so
          its receipts and billing page are in your name. We
          store your Stripe customer and subscription IDs, which price you
          chose, the subscription&apos;s status, and when it renews or ends
          — enough to know whether you are on Pro, nothing more. Stripe keeps
          its own payment records as its privacy policy and the law require.
        </p>
        <p>
          If you follow bills for email alerts, we store which bills you
          follow and when each was last included in an alert. Alert emails
          list public actions on those bills; they contain no tracking
          pixels and no rewritten links, so we do not know whether you opened
          or clicked one. We keep a copy of each sent alert email for seven
          days so we can investigate delivery problems, then delete it. Every
          alert email has a link that stops all alerts without signing in.
        </p>
      </Section>


      <Section number={5} title="Cookies and local storage">
        <p>
          We use a small number of cookies and browser-storage entries,
          all of them functional — none are advertising trackers:
        </p>
        <ul className="space-y-3 mt-4">
          {cookies.map((c) => (
            <li
              key={c.name}
              className="border-b border-line pb-3 last:border-0"
            >
              <p className="font-mono text-sm text-ink">{c.name}</p>
              <p className="text-sm text-ink-3 leading-relaxed mt-1">
                {c.purpose}{' '}
                <span className="text-ink/70">({c.lifespan})</span>
              </p>
            </li>
          ))}
        </ul>
      </Section>


      <Section number={6} title="The services we rely on">
        <p>
          We don&rsquo;t share your data with anyone except the service
          providers that make the site run, and only to the extent needed
          for the job each one does:
        </p>
        <ul className="space-y-3 mt-4">
          {providers.map((p) => (
            <li
              key={p.name}
              className="border-b border-line pb-3 last:border-0"
            >
              <p className="font-serif text-base font-semibold tracking-tight">
                {p.name}
              </p>
              <p className="text-sm text-ink-3 leading-relaxed mt-1">
                {p.role}
              </p>
            </li>
          ))}
        </ul>
        <p className="mt-4">
          All of these providers process data in the United States.
        </p>
        <p>
          Our server also reads public sources that receive nothing about
          you: the Congress.gov API, the congress-legislators project&rsquo;s
          files, and each member&rsquo;s official home page, which it visits
          once a day to check which accounts it links. No reader&rsquo;s
          data is part of those visits.
        </p>
      </Section>


      <Section number={7} title="What we never do">
        <ul className="space-y-2 list-disc pl-5">
          <li>We never sell or rent your data to anyone.</li>
          <li>
            We show no ads and use no advertising trackers or data
            brokers.
          </li>
          <li>
            We don&rsquo;t share your data with third parties beyond the
            service providers listed above, unless the law requires it.
          </li>
          <li>
            We don&rsquo;t ask for — and don&rsquo;t want — any sensitive
            personal information.
          </li>
        </ul>
      </Section>


      <Section number={8} title="How long we keep things">
        <p>
          Account data, your profile photo, saved bills, and signed-in chat history are kept
          for as long as your account exists. Sign-in sessions expire
          after at most 60 days of inactivity. Signed-out chat
          conversations are keyed to a cookie that expires after 60 days.
          Analytics data, including feedback and survey answers, is
          retained by PostHog under its standard retention policies,
          except the text of recorded answers (your question, the
          conversation and the answer), which PostHog deletes after 30
          days. Pictures attached to feedback are deleted from our
          database after 180 days.
        </p>
      </Section>


      <Section number={9} title="Your choices and rights">
        <p>
          You can read everything on this site without an account. You
          can block or clear cookies at any time — the site keeps working
          (you would be signed out, and analytics simply stops). To change
          or reset your password, use &ldquo;Change password&rdquo; on your
          account page or &ldquo;Forgot password?&rdquo; on the sign-in page;
          either emails you a code to set a new one.
        </p>
        <p>
          To delete your account — along with your profile photo, saved
          bills and chat history — or to request a copy of the data we hold about you,
          email{' '}
          <a
            href="mailto:hi@billsincongress.com"
            className="link focus-ring rounded-xs"
          >
            hi@billsincongress.com
          </a>{' '}
          and we&rsquo;ll take care of it.
        </p>
      </Section>


      <Section number={10} title="Children">
        <p>
          The site is an educational resource that anyone can read, but
          it is not directed at children under 13, and we ask that
          children under 13 not create accounts.
        </p>
      </Section>


      <Section number={11} title="Changes to this policy">
        <p>
          If our data practices change, we will update this page and the
          &ldquo;last updated&rdquo; date at the top. Because the project
          is open source, the{' '}
          <ExternalLink href="https://github.com/shreyashguptas/billsincongress">
            full history of this policy
          </ExternalLink>{' '}
          is publicly visible on GitHub.
        </p>
      </Section>
    </LegalPage>
  );
}

const summary = [
  'We never sell your data. No ads, no ad trackers, no data brokers.',
  'You can read every bill without an account.',
  'Members’ social media links take you to X, Facebook, Instagram or YouTube, which have their own privacy policies.',
  'An account is just an email and password (or Google sign-in) — nothing more.',
  'AI questions are answered by Claude, called directly on our own Anthropic account and run on US servers. Anthropic does not train on them and deletes them within 30 days.',
  'The text of every question you ask is also recorded in our analytics (PostHog), so we can see what people want to know. Each answer is recorded there too, with the conversation it came from, so we can find and fix wrong ones; that text is deleted after 30 days.',
  'Signed-in conversations are saved to your account and visible only to you; signed-out conversations are never stored on our servers.',
  'We email you only for account reasons and bill alerts you turn on — never marketing.',
  'Reading is free. If you pay for Pro, Stripe handles your card; we never see it.',
];

const cookies = [
  {
    name: 'Sign-in session cookies',
    purpose:
      'Keep you signed in to your account so you don’t have to log in on every visit.',
    lifespan: 'up to 60 days',
  },
  {
    name: 'bic_bill_chat_session',
    purpose:
      'A random ID that enforces the daily AI-chat limit for signed-out visitors. Contains no personal information.',
    lifespan: '60 days',
  },
  {
    name: 'Cloudflare bot check (__cf_bm, cf_clearance)',
    purpose:
      'Set by Cloudflare, our host, to tell people apart from automated scrapers. Contains no personal information and is not used for analytics.',
    lifespan: '30 minutes',
  },
  {
    name: 'PostHog analytics (ph_*)',
    purpose:
      'Distinguishes one visitor from another so usage statistics are accurate.',
    lifespan: 'up to 1 year',
  },
  {
    name: 'Theme preference (local storage)',
    purpose: 'Remembers your light/dark mode choice. Never leaves your browser.',
    lifespan: 'until cleared',
  },
  {
    name: 'bic_known_account (local storage)',
    purpose:
      'Remembers that an account has been signed in on this browser, so the header offers “Sign in” rather than “Sign up”. Holds the value 1 and nothing else — no email, no account ID — stays after you sign out, and never leaves your browser.',
    lifespan: 'until cleared',
  },
  {
    name: 'bic_found_it_seen (local storage)',
    purpose:
      'Remembers that we already asked “Did you find what you were looking for?” on this browser, so we never ask again. Holds the value 1 and never leaves your browser.',
    lifespan: 'until cleared',
  },
  {
    name: 'bic_ask_shortcut (local storage)',
    purpose:
      'Remembers that you turned off the / key that opens Ask. Written only while it is off, holds the value off and nothing else, and never leaves your browser.',
    lifespan: 'until cleared',
  },
  {
    name: 'bic_visit_* (session storage)',
    purpose:
      'Counts the pages of this visit, so that question waits for your third page, and notes whether you opened the Feedback box. Never leaves your browser.',
    lifespan: 'until you close the tab',
  },
  {
    name: 'bic_bills_last_list (session storage)',
    purpose:
      'Holds the address of the bills list you last had, with its search and filters, so “All bills” on a bill page returns to it. Never leaves your browser.',
    lifespan: 'until you close the tab',
  },
  {
    name: 'bic_school_site, bic_teacher_banner_shown (session storage)',
    purpose:
      'Remembers, for this visit, that you arrived from Google Classroom, Canvas, Teams or Schoology, so the “Teaching with this?” line can show, and that it has been shown. Never leaves your browser.',
    lifespan: 'until you close the tab',
  },
  {
    name: 'bic_teacher_banner_dismissed (local storage)',
    purpose: 'Remembers that you closed the “Teaching with this?” line, so it stays closed. Holds the value 1 and never leaves your browser.',
    lifespan: 'until cleared',
  },
  {
    name: 'Offline page (service worker cache)',
    purpose:
      'A copy of the site’s one “You’re offline” page, shown if you open the site with no connection. Holds nothing about you and none of the pages you read.',
    lifespan: 'until cleared',
  },
];

const providers = [
  {
    name: 'Convex',
    role: 'Our database and authentication backend. Stores accounts (with your profile photo, if you add one), saved bills, followed bills, chat history, your plan status, pictures attached to feedback (for 180 days), teachers’ sign-ups from the For teachers page, the public bill data, and members’ official accounts.',
  },
  {
    name: 'Cloudflare',
    role: 'Hosts and serves the website, and protects it from attacks. Processes IP addresses as part of delivering every request.',
  },
  {
    name: 'PostHog',
    role: 'Product analytics (US cloud): page views, clicks, session replay, performance, and error reports. Once you sign in, receives your email address and name, to link your activity to your account; replay hides both, and your profile photo, on screen. Receives the full text of every question you ask the assistant, a record of each answer (the conversation so far, the public records looked up, and the answer; that text is deleted after 30 days), and the feedback and survey answers you send. Also delivers account emails (sign-up verification and password-reset codes, and notices when your Pro plan starts, changes or ends) and the bill alerts you turn on, for which it receives your email address and the message.',
  },
  {
    name: 'OpenRouter',
    role: 'Used only as a backup: when Claude cannot answer, routes your question to a backup AI model on US providers that do not retain it, and when Anthropic’s web search fails, runs the backup web search. Receives your question and the relevant public bill details — not your identity.',
  },
  {
    name: 'Anthropic',
    role: 'Makes Claude, the AI models that write the answers and run the web search, called directly on our own account and run on US servers. Receives your question and the relevant public bill details — not your identity. Does not train on them and deletes them within 30 days. When Claude cannot answer, a backup model on US providers that do not retain questions answers instead.',
  },
  {
    name: 'Exa',
    role: 'Backup web search, used only when our own records cannot answer and Anthropic’s web search fails. Receives a rewritten neutral search phrase, never your question in your own words and never your identity.',
  },
  {
    name: 'Stripe',
    role: 'Only if you subscribe to Pro: takes the payment and runs the subscription. Receives your email address, name and card details; we never see the card.',
  },
  {
    name: 'Google',
    role: 'Only if you choose “Sign in with Google”: provides us your name, email, and profile picture.',
  },
];
