import { describe, expect, it } from 'vitest';
import { readsAsLostConnection, readsAsNoAnswer } from './fetchNoAnswer';
import { appointmentHistoryFailureText, AppointmentHistoryReadError } from './calendarExportFailure';
import { settleMemberSupportCommit } from '../features/memberSupportNotice';

// The devices' own words, from the #13618 probe on Dec 9, 2026
// (an iPhone 17 simulator and a Pixel 7 emulator).
const ANDROID_CLOSED_PORT = 'fetch failed: java.net.ConnectException: Failed to connect to /10.0.2.2:1';
const ANDROID_NO_HOST = 'fetch failed: java.net.UnknownHostException: Unable to resolve host "portal.example": No address associated with hostname';
const IPHONE_CLOSED_PORT = 'fetch failed: UnexpectedException: Could not connect to the server. (at ExpoModulesCore/Promise.swift:56)';
const REFUSED_REDIRECT = "fetch failed: Redirect is not allowed when redirect mode is 'error'";

describe('reading a fetch that got no answer', () => {
  it.each([
    ANDROID_CLOSED_PORT, ANDROID_NO_HOST, IPHONE_CLOSED_PORT,
    `Error: ${ANDROID_CLOSED_PORT}`,
    'TypeError: Network request failed', 'Failed to fetch', 'AbortError: Aborted',
    'fetch failed: java.net.SocketTimeoutException: timeout',
    'fetch failed: UnexpectedException: The request timed out. (at ExpoModulesCore/Promise.swift:56)',
    'Network request timed out',
    // A handshake that timed out or was cut is still the connection.
    'fetch failed: javax.net.ssl.SSLHandshakeException: Read error: ssl=0x7b: I/O error during system call, Connection reset by peer',
    'fetch failed: java.net.SocketTimeoutException: SSL handshake timed out',
    // Ledger 1464 a: Android's words for a connection that dropped mid-handshake.
    'fetch failed: javax.net.ssl.SSLException: Read error: ssl=0x7b: I/O error during system call, Software caused connection abort',
    'fetch failed: javax.net.ssl.SSLHandshakeException: Connection closed by peer',
    'fetch failed: javax.net.ssl.SSLException: Write error: ssl=0x7b: I/O error during system call, Broken pipe',
    'fetch failed: javax.net.ssl.SSLProtocolException: unexpected end of stream on https://portal.example/...',
  ])('reads %s as no answer', (message) => {
    expect(readsAsNoAnswer(message)).toBe(true);
  });

  it.each([
    REFUSED_REDIRECT,
    `Error: ${REFUSED_REDIRECT}`,
    'fetch failed: expo.modules.fetch.FetchRedirectException',
    // Ledger 1450 b: a certificate or TLS refusal is not the member's connection.
    'fetch failed: javax.net.ssl.SSLHandshakeException: java.security.cert.CertPathValidatorException: Trust anchor for certification path not found.',
    'fetch failed: UnexpectedException: An SSL error has occurred and a secure connection to the server cannot be made.',
    'fetch failed: UnexpectedException: The certificate for this server is invalid.',
    'fetch failed: UnexpectedException: The resource could not be loaded because the App Transport Security policy requires the use of a secure connection.',
    // The app's own read deadline keeps each place's message (#13635).
    'Read timed out', 'TimeoutError: Read timed out',
    // A server's own words are never a lost connection.
    'chart unavailable', 'permission denied for function save_pulse_chart', '',
  ])('does not read %s as no answer', (message) => {
    expect(readsAsNoAnswer(message)).toBe(false);
  });
});

// #13635: two places that read it and have no test file of their own.
describe('one-on-one history reads that got no answer (calendar export)', () => {
  const LOST = 'That one-on-one history could not be loaded. Check your connection and try again.';
  it.each([ANDROID_CLOSED_PORT, IPHONE_CLOSED_PORT])('reads %s as a lost connection', (words) => {
    expect(appointmentHistoryFailureText(new Error(words))).toBe(LOST);
    expect(appointmentHistoryFailureText(new AppointmentHistoryReadError({ code: '', message: `Error: ${words}` }, 0))).toBe(LOST);
  });
  it('keeps a refused redirect and a server timeout off the lost connection', () => {
    expect(appointmentHistoryFailureText(new Error(REFUSED_REDIRECT))).not.toBe(LOST);
    expect(appointmentHistoryFailureText(new AppointmentHistoryReadError({ message: 'upstream request timeout' }, 504))).not.toBe(LOST);
  });
});

describe('worker support writes that got no answer', () => {
  const LOST = 'Check your connection. We couldn’t confirm this change.';
  const failed = async (error: unknown) => (await settleMemberSupportCommit(async () => { throw error; }, 'Saved.')).notice?.message;
  it.each([ANDROID_CLOSED_PORT, ANDROID_NO_HOST, IPHONE_CLOSED_PORT])('reads %s as a lost connection', async (words) => {
    expect(await failed(new Error(words))).toBe(LOST);
    expect(await failed({ code: '', message: `Error: ${words}` })).toBe(LOST);
  });
  // Ledger 1464 b: a thrown error with the client's own code is still read by its words.
  it('reads a thrown error carrying a client code by its words', async () => {
    expect(await failed(Object.assign(new Error(ANDROID_CLOSED_PORT), { code: 'ERR_NETWORK' }))).toBe(LOST);
  });
  it('keeps a refused redirect and a server code off the lost connection', async () => {
    expect(await failed(new Error(REFUSED_REDIRECT))).toBe('That change was not confirmed. Try again.');
    expect(await failed(Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' }))).toBe('That change was not confirmed. Try again.');
  });
});

// Ledger 1495 b: the app's own "offline" words, with or without the
// "TypeError: " a client puts before a thrown error's name.
describe('reading the app\u2019s own offline words', () => {
  it.each(['offline', 'Offline: no network', 'TypeError: offline', 'typeerror:offline', `Error: ${IPHONE_CLOSED_PORT}`])('reads %s as a lost connection', (message) => {
    expect(readsAsLostConnection(message)).toBe(true);
  });
  it.each(['Went offline at noon', 'Error: offline', 'TypeError: officer offline', REFUSED_REDIRECT, '<html>502 Bad Gateway</html>'])('keeps %s off the lost connection', (message) => {
    expect(readsAsLostConnection(message)).toBe(false);
  });
});
