// Settings for the self-hosted build.
window.RCR_CONFIG = {
  // Leaderboard endpoint. On Cloudflare Pages (*.pages.dev) the bundled functions answer on the same site.
  // On any other host (Vercel, a custom domain) the game talks to the Cloudflare one, so the ranking is shared.
  api: /\.pages\.dev$/.test(location.hostname) ? '/api/scores' : 'https://red-candle-run.pages.dev/api/scores',
  // The token shown on the title screen and on share cards. Remove this block to hide it.
  token: {
    symbol: '$SHITMAS',
    mint: 'Ega2JWfYufUtmhPCDa3KZySBmGfH2kUPxg3UTk8Epump',
    url: 'https://pump.fun/coin/Ega2JWfYufUtmhPCDa3KZySBmGfH2kUPxg3UTk8Epump'
  }
  // site: 'yourdomain.com'   // text printed on share cards; defaults to the page's address
  // holders: false           // hide the wallet link and holder rewards (they also stay hidden until the server has an RPC key)
};
