// CloudFront Function (viewer request). A private S3 bucket has no index pages
// for folders, so /tilastot/ is served from /tilastot/index.html.
function handler(event) {
  var request = event.request;
  var uri = request.uri;

  if (uri.endsWith('/')) {
    request.uri = uri + 'index.html';
    return request;
  }

  // /tilastot -> /tilastot/ so relative links on the page work.
  if (!uri.split('/').pop().includes('.')) {
    return {
      statusCode: 301,
      statusDescription: 'Moved Permanently',
      headers: { location: { value: uri + '/' } },
    };
  }

  return request;
}
