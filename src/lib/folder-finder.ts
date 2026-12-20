/** "2024/Eid/a.jpg" → ["2024/Eid", "a.jpg"] */
export function splitPath(path: string): [folder: string, name: string] {
  const cut = path.lastIndexOf("/");
  return [path.slice(0, Math.max(0, cut)), path.slice(cut + 1)];
}

/** Opens folders by their path below `root`, each of them once, however many files are in it. */
export function folderFinder(
  root: FileSystemDirectoryHandle,
  options: FileSystemGetDirectoryOptions = {},
): (path: string) => Promise<FileSystemDirectoryHandle> {
  const folders = new Map([["", Promise.resolve(root)]]);
  const find = (path: string): Promise<FileSystemDirectoryHandle> => {
    const known = folders.get(path);
    if (known) return known;
    const [outer, name] = splitPath(path);
    const found = find(outer).then((folder) => folder.getDirectoryHandle(name, options));
    folders.set(path, found);
    found.catch(() => folders.delete(path));
    return found;
  };
  return find;
}
