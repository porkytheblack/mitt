/** The header and the sidebar of a profile page, each asking the cache for the user it shows. */
export async function renderProfile(cache, id) {
  const [header, sidebar] = await Promise.all([
    cache.get(id).then((user) => `<h1>${user.name}</h1>`),
    cache.get(id).then((user) => `<aside>${user.email}</aside>`),
  ]);
  return `${header}\n${sidebar}`;
}
