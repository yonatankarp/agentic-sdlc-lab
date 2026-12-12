/** Every user, sorted by name. */
export function listUsers(users) {
  return [...users].sort((a, b) => a.name.localeCompare(b.name));
}
