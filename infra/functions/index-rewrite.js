// CloudFront Function (viewer request).
// 1. One official address: when the custom domain is in use, requests to the
//    distribution's own cloudfront.net address are sent to it.
// 2. A private S3 bucket has no index pages for folders, so /tilastot/ is
//    served from /tilastot/index.html.
var CANONICAL_HOST = ''; // filled in by the stack (web-stack.ts) with the custom domain

function redirect(location) {
  return {
    statusCode: 301,
    statusDescription: 'Moved Permanently',
    headers: { location: { value: location } },
  };
}

function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (CANONICAL_HOST && request.headers.host.value !== CANONICAL_HOST) {
    return redirect('https://' + CANONICAL_HOST + uri);
  }

  if (uri.endsWith('/')) {
    request.uri = uri + 'index.html';
    return request;
  }

  // /tilastot -> /tilastot/ so relative links on the page work.
  // Slashes at the start are made one: a browser reads "Location: //other.site/" as
  // another site, so the game's address could be used to send people elsewhere.
  if (!uri.split('/').pop().includes('.')) {
    return redirect(uri.replace(/^[/\\]+/, '/') + '/');
  }

  return request;
}
