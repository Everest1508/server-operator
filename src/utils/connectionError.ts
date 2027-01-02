const REASONS: [RegExp, string][] = [
  [/ENETUNREACH|EHOSTUNREACH|ENETDOWN|EADDRNOTAVAIL/, "The server can't be reached. Check your internet connection or VPN."],
  [/ENOTFOUND|EAI_AGAIN/, 'The address was not found. Check the host name and your internet connection.'],
  [/ETIMEDOUT|timed out/i, 'The server did not answer. It may be off, or a firewall is blocking port 22.'],
  [/ECONNREFUSED/, 'The server refused the connection. SSH may not be running on port 22.'],
  [/ECONNRESET|EPIPE|Not connected|No response from server|Connection lost/i, 'The connection to the server was lost.'],
  [/authentication methods failed/i, 'The sign-in was refused. Check the user name and the key or password.'],
];

/** A connection problem in plain words. Nothing when it is another kind of error, or the proxy's. */
export const explainConnection = (message: string): string | undefined => (/proxy|socks/i.test(message) ? undefined : REASONS.find(([re]) => re.test(message))?.[1]);
