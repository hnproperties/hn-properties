import type { Metadata } from 'next';
import Link from 'next/link';
import { currentOwner } from '@/lib/owner-session';
import { site } from '@/lib/constants';
import DeleteAccountButton from '@/components/account/DeleteAccountButton';

export const metadata: Metadata = { title: 'Delete your account', alternates: { canonical: '/delete-account' } };

export const dynamic = 'force-dynamic';

/** Linked from Google Play's Data safety form, so it must work without signing in. */
export default async function DeleteAccountPage() {
  const account = await currentOwner();

  return (
    <div className="wrap max-w-3xl py-14">
      <h1 className="display text-3xl">Delete your HN Properties account</h1>
      <p className="mt-3 text-[var(--ink-soft)]">
        This is for the account you use in the HN Properties app and on this website.
      </p>

      <div className="plate mt-8 p-5">
        {account ? (
          <DeleteAccountButton email={account.email} />
        ) : (
          <>
            <p>Sign in with the same Google account, and the delete button will appear here.</p>
            <Link href="/sign-in?next=/delete-account" className="btn btn-ghost mt-3">
              Sign in
            </Link>
          </>
        )}
      </div>

      <div className="mt-8 space-y-6 leading-relaxed text-[var(--ink-soft)]">
        <section>
          <h2 className="display text-xl text-[var(--ink)]">Other ways to ask</h2>
          <p className="mt-2">
            In the app, open Account and choose &ldquo;Delete my account&rdquo;. If you can&apos;t sign in, call{' '}
            {site.phone} or email <a className="underline" href={`mailto:${site.email}?subject=Delete%20my%20account`}>{site.email}</a>.
          </p>
        </section>
        <section>
          <h2 className="display text-xl text-[var(--ink)]">What is deleted straight away</h2>
          <p className="mt-2">
            Your sign-in account: your name, email address and photo from Google, your &ldquo;sold&rdquo; and
            &ldquo;rented out&rdquo; messages, and the link between your phone and your account.
          </p>
        </section>
        <section>
          <h2 className="display text-xl text-[var(--ink)]">What our team removes within 30 days</h2>
          <p className="mt-2">
            Any property you listed with us, its photos, and the contact details you gave us. We keep only
            records of completed deals that the law requires us to keep.
          </p>
        </section>
      </div>
    </div>
  );
}
