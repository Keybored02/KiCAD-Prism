/**
 * A file's name in a list. With `onOpen` the whole row opens the file: the row is
 * `relative`, and so are the buttons in it that do something else.
 */
export function FileName({ name, onOpen }: { name: string; onOpen?: () => void }) {
    if (!onOpen) return <p className="text-sm font-medium truncate">{name}</p>;
    return (
        <button
            type="button"
            onClick={onOpen}
            className="block max-w-full truncate text-left text-sm font-medium after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring"
        >
            {name}
        </button>
    );
}
