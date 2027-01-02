// Every facade over one signed-in client belongs to the same reader's app
// lifetime. This gives them one opaque identity to key shared state on, without
// handing the mutable client itself around.
/** @type {WeakMap<object, object>} */
const lifetimes = new WeakMap();

/**
 * @param {any} client a client, or a facade that carries `readerLifetime`
 * @returns {object}
 */
export function readerLifetimeOf(client) {
  if (client.readerLifetime) return client.readerLifetime;
  const known = lifetimes.get(client);
  if (known) return known;
  const lifetime = Object.freeze({});
  lifetimes.set(client, lifetime);
  return lifetime;
}
