/****************************************************
 * Metabase Server Caller - Local entrypoint
 * Node.js 18+ / 24 compatible
 ****************************************************/

const app = require("./app");
const PORT = process.env.PORT || 8080;

app.listen(PORT, () => {
  console.log(`Server running on http://localhost:${PORT}`);
});
