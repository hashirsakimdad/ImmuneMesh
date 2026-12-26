// Synthetic HTML is parsed into a detached template and NEVER mounted.
// Domain names are reserved examples; the agent does not fetch or navigate.
export const FIXTURES = Object.freeze({
  healthy: {
    url: 'https://example.test/signin',
    description: 'A same-origin HTTPS form that uses POST, with no external resource references.',
    html: '<form method="post" action="/signin"><input type="password" name="password"><button>Sign in</button></form>'
  },
  risky: {
    url: 'https://example.test/signin',
    description: 'A GET password form, cross-origin HTTP action, and HTTP resource references.',
    html: '<form method="get" action="http://identity.example.test/signin"><input type="password" name="password"><button>Sign in</button></form><script src="http://cdn.example.test/app.js"></script><img src="http://cdn.example.test/photo.png">'
  },
  http: {
    url: 'http://example.test/signin',
    description: 'An HTTP page with a same-origin password form.',
    html: '<form method="post"><input type="password" name="password"><button>Sign in</button></form>'
  }
});
