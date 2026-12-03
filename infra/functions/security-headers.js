// CloudFront Function (viewer response). Only this site's own files may run:
// no third-party scripts, fonts or trackers. Same headers as on the web host.
// HSTS is left out until the certificate has renewed once without trouble.
// Error responses (403 for a missing file) do not get these: CloudFront skips this
// function for them. A custom response headers policy would cover them but needs a
// higher pricing plan, and the managed one on the Free plan adds a one-year HSTS.
function handler(event) {
  var headers = event.response.headers;

  headers['content-security-policy'] = {
    value:
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
      "img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; " +
      "frame-ancestors 'none'; base-uri 'self'; form-action 'none'",
  };
  headers['x-content-type-options'] = { value: 'nosniff' };
  headers['referrer-policy'] = { value: 'no-referrer' };

  return event.response;
}
