// The links that hand a person over to their agent. Pure TypeScript with no Worker imports, because the super app
// imports it.

/**
 * The longest address an ask may make. It stays under what the agents' own links are documented to carry (5,000
 * characters at the least) and under the 8,000 or so that many servers allow a request line.
 */
export const ASK_URL_MAX = 4000;

/**
 * The address that opens an agent with a message typed in; `open` makes that address from a message. `words` is the
 * whole ask. When it would make the address longer than `ASK_URL_MAX`, `pointer` goes in its place: one line that
 * names the saved request for the agent to read.
 */
export function askUrl(open: (message: string) => string, words: string, pointer: string) {
  const url = open(words);
  return url.length <= ASK_URL_MAX ? url : open(pointer);
}

/**
 * The address that opens Claude's own "Add custom connector" box with this Handroll's name and address filled in.
 * Claude shows where the values came from and adds nothing until the person confirms.
 */
export const claudeConnectUrl = (mcpUrl: string) => `https://claude.ai/customize/connectors?modal=add-custom-connector&connectorName=Handroll&connectorUrl=${encodeURIComponent(mcpUrl)}`;
