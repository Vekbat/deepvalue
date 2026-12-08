/**
 * A model id as a reader should see it: "claude-sonnet-5-5" is Claude Sonnet 5.5.
 * A stand-in or an id this does not recognise is shown as it is.
 */
export function modelName(id: string): string {
  const match = /^claude-(opus|sonnet|haiku|fable|mythos)-(\d+)(?:-(\d+))?(?:-\d{8})?$/.exec(id.trim());
  if (!match) return id;
  const [, family, major, minor] = match;
  return `Claude ${family!.charAt(0).toUpperCase()}${family!.slice(1)} ${major}${minor ? `.${minor}` : ""}`;
}
