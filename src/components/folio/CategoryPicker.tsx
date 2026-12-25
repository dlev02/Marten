import { useMemo, useState } from "react";
import type { Id } from "../../../convex/_generated/dataModel";
import { categoryOptions, useData } from "../../lib/data";
import { Picker, type PickerOption } from "./ui";
import { CategoryEditor } from "../../features/settings/Categories";

/**
 * Shared editable category selector with pinned inline "+ Create category"
 * action. Picks a smart default group based on the current category or kind,
 * prefills typed search text, and selects the newly created category on save.
 */
export function CategoryPicker({
  label,
  value,
  onChange,
  kind,
  leading,
  placeholder,
  className = "",
  disabled = false,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void | Promise<unknown>;
  kind?: "expense" | "income" | "transfer";
  leading?: PickerOption[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
}) {
  const data = useData();
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");

  const options = useMemo(
    () => (leading ? [...leading, ...categoryOptions(data)] : categoryOptions(data)),
    [data, leading],
  );

  const defaultGroup = useMemo<Id<"groups"> | undefined>(() => {
    const current = data.categories.find((c) => c._id === value);
    if (
      current &&
      current.name.trim().toLowerCase() !== "uncategorized" &&
      (!kind || data.groups.find((g) => g._id === current.groupId)?.kind === kind)
    ) {
      return current.groupId;
    }
    const desiredKind = kind ?? "expense";
    return (
      data.groups.find((g) => g.kind === desiredKind)?._id ?? data.groups[0]?._id
    );
  }, [data.categories, data.groups, kind, value]);

  return (
    <>
      <Picker
        label={label}
        value={value}
        onChange={(id) => void onChange(id)}
        options={options}
        placeholder={placeholder}
        className={className}
        disabled={disabled}
        createLabel="Create category"
        onCreate={(search) => {
          setDraftName(search);
          setCreating(true);
        }}
      />
      {creating && (
        <CategoryEditor
          initialName={draftName}
          defaultGroup={defaultGroup}
          defaultKind={kind ?? "expense"}
          onSaved={(id) => onChange(id)}
          onClose={() => {
            setCreating(false);
            setDraftName("");
          }}
        />
      )}
    </>
  );
}
