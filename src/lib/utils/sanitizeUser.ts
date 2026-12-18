/** Membuang field `password` (hash bcrypt) sebelum data user dikirim ke browser. */
export function omitPassword<T extends { password?: unknown }>(user: T): Omit<T, "password"> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { password, ...rest } = user;
  return rest;
}
