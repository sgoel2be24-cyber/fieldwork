import { defineChannel, GET, POST, OPTIONS } from 'eve/channels';
import { handleApi } from '../../server/api';
export default defineChannel({
  routes: [
    GET('/api/health', (request) => handleApi(request)),
    ...['/api/prepare', '/api/answers', '/api/discover', '/api/extract'].flatMap((path) => [
      POST(path, (request) => handleApi(request)),
      OPTIONS(path, (request) => handleApi(request)),
    ]),
    OPTIONS('/api/health', (request) => handleApi(request)),
  ],
});
