import { MousePointerClickIcon } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge } from "~/components/admin/ui/badge";
import { Button } from "~/components/admin/ui/button";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "~/components/admin/ui/command";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "~/components/admin/ui/popover";
import { Separator } from "~/components/admin/ui/separator";
import { Checkbox } from "~/components/common/checkbox";

interface Relation {
  id: string;
  name: string;
}

interface RelationSelectorProps {
  maxSelected?: number;
  onChange: (selectedIds: string[]) => void;
  relations: Relation[];
  selectedIds: string[];
}

/** Mounting every option froze the page; the search reaches the rest. */
const MAX_VISIBLE_OPTIONS = 50;

const COMBINING_MARKS = /\p{M}/gu;
const WORD_SEPARATORS = /[\s-]+/gu;

/** Makes "Trí Tuệ", "tri tue" and the slug "tri-tue" compare as equal. */
const toSearchable = (text: string): string =>
  text
    .toLowerCase()
    .normalize("NFD")
    .replace(COMBINING_MARKS, "")
    .replaceAll("đ", "d")
    .replace(WORD_SEPARATORS, " ")
    .trim();

/** Mounted only while the popover is open, so each opening starts fresh. */
const RelationOptions = ({
  relations,
  selectedIds,
  onChange,
}: RelationSelectorProps) => {
  const [search, setSearch] = useState("");
  // Listed first. Not updated on toggle, so a clicked option keeps its place
  const [pinnedIds, setPinnedIds] = useState(selectedIds);
  const searchable = useMemo(
    () =>
      relations.map((relation) => ({
        relation,
        text: toSearchable(relation.name),
      })),
    [relations]
  );

  const selected = new Set(selectedIds);
  const pinned = new Set(pinnedIds);
  const query = toSearchable(search);

  const first: Relation[] = [];
  const startsWithQuery: Relation[] = [];
  const rest: Relation[] = [];
  for (const { relation, text } of searchable) {
    if (query ? text === query : pinned.has(relation.id)) {
      first.push(relation);
    } else if (query && text.startsWith(query)) {
      startsWithQuery.push(relation);
    } else if (text.includes(query)) {
      rest.push(relation);
    }
  }
  const matches = [...first, ...startsWithQuery, ...rest];
  // Selected options that match are never cut off, wherever they rank
  let freeSlots = MAX_VISIBLE_OPTIONS;
  const visibleRelations = matches.filter(
    ({ id }) => pinned.has(id) || freeSlots-- > 0
  );

  return (
    <Command shouldFilter={false}>
      <CommandInput
        onValueChange={(value) => {
          setSearch(value);
          setPinnedIds(selectedIds);
        }}
        placeholder="Search..."
        value={search}
      />
      <CommandList>
        <CommandEmpty>No results found.</CommandEmpty>
        <CommandGroup>
          {visibleRelations.map((alt) => {
            const isSelected = selected.has(alt.id);

            return (
              <CommandItem
                className="gap-2"
                key={alt.id}
                onSelect={() => {
                  const newSelected = isSelected
                    ? selectedIds.filter((id) => id !== alt.id)
                    : [...selectedIds, alt.id];
                  onChange(newSelected);
                }}
                value={alt.id}
              >
                <Checkbox checked={isSelected} />
                <span>{alt.name}</span>
              </CommandItem>
            );
          })}
        </CommandGroup>
      </CommandList>

      {visibleRelations.length < matches.length && (
        <p
          aria-live="polite"
          className="text-muted-foreground border-t px-3 py-2 text-xs"
        >
          {`Showing ${visibleRelations.length} of ${matches.length.toLocaleString()}. Type to narrow the list.`}
        </p>
      )}

      {selectedIds.length > 0 && (
        <div className="border-t p-1">
          <Button
            className="w-full"
            onClick={() => onChange([])}
            variant="ghost"
          >
            Clear selection
          </Button>
        </div>
      )}
    </Command>
  );
};

export const RelationSelector = ({
  relations,
  selectedIds,
  onChange,
}: RelationSelectorProps) => {
  const selected = new Set(selectedIds);
  const selectedRelations = relations.filter((rel) => selected.has(rel.id));

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          className="w-full justify-start gap-2.5 px-3"
          prefix={<MousePointerClickIcon />}
          suffix={
            <Badge className="ml-auto size-auto px-1.5" variant="outline">
              {selectedRelations.length}
            </Badge>
          }
          variant="outline"
        >
          <Separator orientation="vertical" />

          <div className="relative flex flex-1 items-center gap-1 overflow-hidden">
            {selectedRelations.length === 0 && (
              <span className="font-normal text-muted-foreground">Select</span>
            )}

            {selectedRelations.map((relation) => (
              <Badge className="px-1.5" key={relation.id} variant="secondary">
                {relation.name}
              </Badge>
            ))}
          </div>
        </Button>
      </PopoverTrigger>

      <PopoverContent align="start" className="p-0">
        <RelationOptions
          onChange={onChange}
          relations={relations}
          selectedIds={selectedIds}
        />
      </PopoverContent>
    </Popover>
  );
};
