/// <reference types="vite/client" />

// src/contract.ts mentions the Worker's Env in signatures the browser never uses, and src/host.ts, which the
// username hint shares with the server, names these of its variables.
type Env = { BASE_HOST: string; SUPER_HOST: string; ENV_SUFFIX: string; RP_ID: string; VAPID_SUBJECT: string };
type D1PreparedStatement = unknown;
