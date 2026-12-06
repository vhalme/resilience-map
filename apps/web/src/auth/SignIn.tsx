import { signInHref } from './api.ts';

/** Shown instead of a screen when nobody is signed in. */
export function SignIn() {
  return (
    <section aria-labelledby="signin-h" className="signin">
      <h2 id="signin-h">Sign in to continue</h2>
      <p>
        Resilience Map is for analysts of public bodies. Signing in shows which body you work for,
        so your scenario runs stay with your organisation.
      </p>
      <a className="button" href={signInHref()}>
        Sign in
      </a>
      <p className="hint">
        Local demo accounts: <code>ana</code> / <code>ana-local</code> (economy ministry),{' '}
        <code>sam</code> / <code>sam-local</code> (stockpiling agency). Both are fictional.
      </p>
    </section>
  );
}
