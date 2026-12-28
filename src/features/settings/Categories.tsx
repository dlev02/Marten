import { useState } from "react";
import { useMutation } from "../../lib/convex";
import { ArrowDown, ArrowUp, Loader2, Merge, Pencil, Plus } from "lucide-react";
import { api } from "../../../convex/_generated/api";
import type { Doc, Id } from "../../../convex/_generated/dataModel";
import { useData } from "../../lib/data";
import { searchCategoryIcons } from "../../lib/categoryIcons";
import { useDirty } from "../../lib/useDirty";
import {
  Button,
  Empty,
  Field,
  IconButton,
  Modal,
  Picker,
  Toggle,
  useTask,
  useToast,
} from "../../components/folio/ui";
import {
  SortableList,
  SortableItem,
  SortableHandle,
} from "../../components/folio/SortableList";
import { moveItem } from "./ordering";
import { Select } from "../../components/folio/Select";
import {
  CategoryIcon,
  CategoryIconPicker,
} from "../../components/folio/CategoryIcon";
export function OrderControls({
  name,
  first,
  last,
  onMove,
}: {
  name: string;
  first: boolean;
  last: boolean;
  onMove: (direction: number) => void;
}) {
  return (
    <span className="settings-order">
      <SortableHandle name={name} />
      <span className="settings-order-buttons">
        <IconButton
          label={`Move ${name} up`}
          disabled={first}
          onClick={() => onMove(-1)}
        >
          <ArrowUp size={12} />
        </IconButton>
        <IconButton
          label={`Move ${name} down`}
          disabled={last}
          onClick={() => onMove(1)}
        >
          <ArrowDown size={12} />
        </IconButton>
      </span>
    </span>
  );
}
export function Categories() {
  const data = useData(),
    task = useTask(),
    reorder = useMutation(api.settings.reorder);
  const [category, setCategory] = useState<Doc<"categories"> | "new" | null>(
      null,
    ),
    [group, setGroup] = useState<Doc<"groups"> | "new" | null>(null),
    [defaultGroup, setDefaultGroup] = useState<Id<"groups"> | undefined>();
  const reorderList = (
    ids: (Id<"categories"> | Id<"groups">)[],
    source: string,
    target: string,
  ) => void task.run(() => reorder({ ids: moveItem(ids, source, target) }));
  const addCategory = (groupId?: Id<"groups">) => {
    setDefaultGroup(groupId);
    setCategory("new");
  };
  return (
    <>
      <div className="settings-section-header">
        <div>
          <h2>Categories</h2>
          <p>Organize your transactions into groups that make sense to you.</p>
        </div>
        <Button icon={<Plus size={15} />} onClick={() => setGroup("new")}>
          Add group
        </Button>
      </div>
      {(["income", "expense", "transfer"] as const).map((kind) => {
        const groups = data.groups
          .filter((g) => g.kind === kind)
          .sort((a, b) => a.order - b.order);
        return (
          <section className="settings-kind" key={kind}>
            <h3>
              {kind === "expense"
                ? "Expenses"
                : kind === "income"
                  ? "Income"
                  : "Transfers"}
              <span>
                {kind === "transfer"
                  ? "Excluded from cash flow"
                  : `${data.categories.filter((c) => groups.some((g) => g._id === c.groupId)).length} categories`}
              </span>
            </h3>
            <SortableList
              ids={groups.map((g) => g._id)}
              disabled={task.busy}
              onReorder={(ids) => task.run(() => reorder({ ids }))}
            >
              {(orderedGroups) =>
                orderedGroups.map((id, groupIndex) => {
                  const g = groups.find((item) => item._id === id)!;
                  const categories = data.categories
                    .filter((c) => c.groupId === g._id)
                    .sort((a, b) => a.order - b.order);
                  return (
                    <SortableItem
                      id={g._id}
                      name={g.name}
                      key={g._id}
                      className="panel settings-category-group"
                    >
                      <div className="settings-group-header">
                        <OrderControls
                          name={g.name}
                          first={groupIndex === 0}
                          last={groupIndex === groups.length - 1}
                          onMove={(direction) =>
                            reorderList(
                              groups.map((item) => item._id),
                              g._id,
                              groups[groupIndex + direction]._id,
                            )
                          }
                        />
                        <strong>{g.name}</strong>
                        <span className="settings-row-spacer" />
                        <IconButton
                          label={`Add category to ${g.name}`}
                          onClick={() => addCategory(g._id)}
                        >
                          <Plus size={16} />
                        </IconButton>
                        <Button
                          className="settings-edit-button"
                          icon={<Pencil size={13} />}
                          aria-label={`Edit ${g.name} group`}
                          onClick={() => setGroup(g)}
                        >
                          Edit
                        </Button>
                      </div>
                      <SortableList
                        ids={categories.map((c) => c._id)}
                        disabled={task.busy}
                        onReorder={(ids) => task.run(() => reorder({ ids }))}
                      >
                        {(orderedCategories) =>
                          orderedCategories.map((id, index) => {
                            const c = categories.find(
                              (item) => item._id === id,
                            )!;
                            return (
                              <SortableItem
                                id={c._id}
                                name={c.name}
                                key={c._id}
                                className={`settings-category-row ${c.enabled ? "" : "disabled"}`}
                              >
                                <OrderControls
                                  name={c.name}
                                  first={index === 0}
                                  last={index === categories.length - 1}
                                  onMove={(direction) =>
                                    reorderList(
                                      categories.map((item) => item._id),
                                      c._id,
                                      categories[index + direction]._id,
                                    )
                                  }
                                />
                                <CategoryIcon
                                  className="settings-category-emoji"
                                  emoji={c.emoji}
                                />
                                <button
                                  className="settings-name-button"
                                  onClick={() => setCategory(c)}
                                >
                                  {c.name}
                                </button>
                                {!c.enabled && (
                                  <span className="settings-badge">
                                    Disabled
                                  </span>
                                )}
                                <Button
                                  className="settings-edit-button"
                                  icon={<Pencil size={13} />}
                                  aria-label={`Edit ${c.name} category`}
                                  onClick={() => setCategory(c)}
                                >
                                  Edit
                                </Button>
                              </SortableItem>
                            );
                          })
                        }
                      </SortableList>
                      {!categories.length && (
                        <button
                          className="settings-add-row"
                          onClick={() => addCategory(g._id)}
                        >
                          <Plus size={14} />
                          Add a category
                        </button>
                      )}
                    </SortableItem>
                  );
                })
              }
            </SortableList>
            {!groups.length && (
              <div className="settings-empty-group">
                No {kind === "expense" ? "expense" : kind} groups yet.
              </div>
            )}
          </section>
        );
      })}
      {!data.groups.length && (
        <Empty
          title="Create your first category group"
          description="Groups determine how transactions appear in your cash flow and reports."
        />
      )}
      {category && (
        <CategoryEditor
          key={category === "new" ? `new-${defaultGroup}` : category._id}
          category={category === "new" ? undefined : category}
          defaultGroup={defaultGroup}
          defaultKind={
            defaultGroup
              ? data.groups.find((g) => g._id === defaultGroup)?.kind
              : undefined
          }
          onClose={() => setCategory(null)}
        />
      )}{" "}
      {group && (
        <GroupEditor
          key={group === "new" ? "new" : group._id}
          group={group === "new" ? undefined : group}
          onClose={() => setGroup(null)}
        />
      )}
    </>
  );
}
export function CategoryEditor({
  category,
  initialName = "",
  defaultGroup,
  defaultKind = "expense",
  onSaved,
  onClose,
}: {
  category?: Doc<"categories">;
  initialName?: string;
  defaultGroup?: Id<"groups">;
  defaultKind?: Doc<"groups">["kind"];
  onSaved?: (id: Id<"categories">) => void | Promise<unknown>;
  onClose: () => void;
}) {
  const data = useData(),
    task = useTask(),
    toast = useToast(),
    save = useMutation(api.settings.saveCategory),
    saveGroup = useMutation(api.settings.saveGroup);
  const suggestedEmoji = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return "•";
    const exact = searchCategoryIcons(trimmed)[0]?.emoji;
    if (exact) return exact;
    for (const word of trimmed.split(/\s+/)) {
      if (word.length < 3) continue;
      const match = searchCategoryIcons(word)[0]?.emoji;
      if (match) return match;
    }
    return "•";
  };
  const [name, setName] = useState(category?.name ?? initialName),
    [emoji, setEmoji] = useState(
      category?.emoji ?? suggestedEmoji(initialName),
    ),
    [customEmoji, setCustomEmoji] = useState(!!category),
    [groupId, setGroupId] = useState<string>(
      category?.groupId ??
        defaultGroup ??
        data.groups.find((g) => g.kind === defaultKind)?._id ??
        data.groups[0]?._id ??
        "",
    ),
    [newGroupName, setNewGroupName] = useState(""),
    [creatingGroup, setCreatingGroup] = useState(false),
    [enabled, setEnabled] = useState(category?.enabled ?? true),
    [merging, setMerging] = useState(false);
  const dirty = useDirty(
    { name, emoji, groupId, newGroupName, enabled },
    true,
    category?._id ?? `new-${initialName}-${defaultGroup ?? ""}`,
  );
  if (category && merging)
    return (
      <CategoryMerge
        category={category}
        onClose={() => setMerging(false)}
        onMerged={onClose}
      />
    );
  const needsGroupName = !data.groups.length || creatingGroup;
  return (
    <Modal
      open
      busy={task.busy}
      dirty={dirty}
      dirtyLabel="this category"
      onClose={onClose}
      title={category ? "Edit category" : "Create category"}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void task.run(async () => {
            const trimmed = name.trim();
            if (!trimmed) throw new Error("Enter a category name.");
            // If creating inline and a disabled category already shares this name,
            // re-enable and select it instead of creating a duplicate.
            if (!category) {
              const match = data.categories.find(
                (c) =>
                  c.name.trim().toLocaleLowerCase() ===
                  trimmed.toLocaleLowerCase(),
              );
              if (match && !match.enabled) {
                await save({
                  id: match._id,
                  name: match.name,
                  emoji: match.emoji,
                  groupId: match.groupId,
                  enabled: true,
                  order: match.order,
                });
                await onSaved?.(match._id);
                toast(`${match.name} is available again`);
                onClose();
                return;
              }
              if (match && onSaved) {
                await onSaved(match._id);
                onClose();
                return;
              }
            }
            let resolvedGroupId = groupId as Id<"groups"> | "";
            if (needsGroupName && newGroupName.trim()) {
              const selectedKind =
                data.groups.find((g) => g._id === groupId)?.kind ?? defaultKind;
              resolvedGroupId = await saveGroup({
                name: newGroupName.trim(),
                kind: selectedKind,
                order: data.groups.length,
              });
            }
            if (!resolvedGroupId)
              throw new Error("Choose or enter a category group.");
            const id = await save({
              ...(category ? { id: category._id } : {}),
              name: trimmed,
              emoji,
              groupId: resolvedGroupId,
              enabled: category ? enabled : true,
              order:
                category?.groupId === resolvedGroupId
                  ? category.order
                  : data.categories.filter((c) => c.groupId === resolvedGroupId)
                      .length,
            });
            await onSaved?.(id);
            toast(category ? "Category saved" : "Category created");
            onClose();
          });
        }}
      >
        <div className="settings-form-grid">
          <Field label="Icon">
            <CategoryIconPicker
              value={emoji}
              onChange={(next) => {
                setCustomEmoji(true);
                setEmoji(next);
              }}
            />
          </Field>
          <Field label="Name">
            <input
              aria-label="Category name"
              value={name}
              onChange={(e) => {
                const nextName = e.target.value;
                setName(nextName);
                if (!category && !customEmoji)
                  setEmoji(suggestedEmoji(nextName));
              }}
              maxLength={120}
              placeholder="e.g. Pet care"
              required
              autoFocus
            />
          </Field>
        </div>
        {data.groups.length > 0 && !creatingGroup ? (
          <Field label="Group">
            <Picker
              label="Category group"
              value={groupId}
              onChange={setGroupId}
              createLabel="Create group"
              onCreate={(search) => {
                setNewGroupName(search);
                setCreatingGroup(true);
              }}
              options={data.groups.map((g) => ({
                value: g._id,
                label: g.name,
                group:
                  g.kind === "expense"
                    ? "Expenses"
                    : g.kind === "income"
                      ? "Income"
                      : "Transfers",
              }))}
            />
          </Field>
        ) : (
          <Field
            label="New group name"
            hint={
              data.groups.length > 0
                ? "This creates a new group for your category."
                : "Your first category needs a group."
            }
          >
            <input
              aria-label="New group name"
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="e.g. Household"
              maxLength={120}
              required
            />
            {data.groups.length > 0 && (
              <button
                type="button"
                className="text-link"
                onClick={() => {
                  setCreatingGroup(false);
                  setNewGroupName("");
                }}
              >
                Choose an existing group instead
              </button>
            )}
          </Field>
        )}
        {category && (
          <Toggle
            label="Enabled"
            description="Disabled categories remain on existing transactions but are hidden from category pickers."
            checked={enabled}
            onChange={setEnabled}
          />
        )}
        <div className="settings-dialog-actions">
          {category && (
            <Button
              type="button"
              tone="quiet"
              className="settings-dialog-secondary"
              icon={<Merge size={15} />}
              disabled={task.busy}
              onClick={() => setMerging(true)}
            >
              Merge into another category
            </Button>
          )}
          <Button type="button" disabled={task.busy} onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            tone="primary"
            disabled={
              task.busy ||
              !name.trim() ||
              (needsGroupName ? !newGroupName.trim() : !groupId)
            }
          >
            {category ? "Save category" : "Create category"}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
/** Folds a duplicate into another category of the same kind, then removes it. */
function CategoryMerge({
  category,
  onClose,
  onMerged,
}: {
  category: Doc<"categories">;
  onClose: () => void;
  onMerged: () => void;
}) {
  const data = useData(),
    merge = useMutation(api.settings.mergeCategories),
    [targetId, setTargetId] = useState(""),
    [progress, setProgress] = useState(""),
    { busy, run } = useTask();
  const kindOf = (id: Id<"groups">) =>
    data.groups.find((g) => g._id === id)?.kind;
  const kind = kindOf(category.groupId);
  const targets = data.categories
    .filter((c) => c._id !== category._id && kindOf(c.groupId) === kind)
    .map((c) => ({
      value: c._id,
      label: c.name,
      icon: <CategoryIcon emoji={c.emoji} />,
      group: data.groups.find((g) => g._id === c.groupId)?.name,
    }));
  const target = data.categories.find((c) => c._id === targetId);
  async function submit() {
    if (!target) return;
    const done = await run(async () => {
      let updated = 0,
        cursor: string | null = null;
      for (;;) {
        const step = await merge({
          sourceId: category._id,
          targetId: target._id,
          cursor,
        });
        updated += step.updated;
        cursor = step.cursor;
        setProgress(`Moved ${updated} transactions…`);
        if (step.done) break;
      }
    }, `Merged into ${target.name}`);
    if (done) onMerged();
  }
  return (
    <Modal
      open
      onClose={busy ? () => {} : onClose}
      title="Merge into another category"
      description={`Move everything filed under ${category.name} into one category, then remove ${category.name}.`}
    >
      <p className="settings-helper">
        Transactions, split lines, rules, recurring schedules, and saved reports
        that use {category.name} switch to the category you choose. Only
        categories of the same type ({kind}) are offered. This cannot be undone.
      </p>
      <Field label="Merge into">
        <Picker
          label="Category to merge into"
          value={targetId}
          onChange={setTargetId}
          options={targets}
          placeholder="Choose a category…"
          disabled={busy}
        />
      </Field>
      {progress && (
        <p role="status" className="settings-helper">
          {progress}
        </p>
      )}
      <div className="settings-dialog-actions">
        <Button type="button" onClick={onClose} disabled={busy}>
          Back
        </Button>
        <Button
          tone="danger"
          disabled={!target || busy}
          onClick={() => void submit()}
          icon={busy ? <Loader2 size={16} className="spin" /> : undefined}
        >
          {busy ? "Merging…" : `Merge and remove ${category.name}`}
        </Button>
      </div>
    </Modal>
  );
}
function GroupEditor({
  group,
  onClose,
}: {
  group?: Doc<"groups">;
  onClose: () => void;
}) {
  const data = useData(),
    task = useTask(),
    save = useMutation(api.settings.saveGroup);
  const [name, setName] = useState(group?.name ?? ""),
    [kind, setKind] = useState<Doc<"groups">["kind"]>(group?.kind ?? "expense");
  const dirty = useDirty({ name, kind }, true, group?._id ?? "new");
  return (
    <Modal
      open
      busy={task.busy}
      dirty={dirty}
      dirtyLabel="this group"
      onClose={onClose}
      title={group ? "Edit group" : "Add group"}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          e.stopPropagation();
          void task.run(async () => {
            await save({
              ...(group ? { id: group._id } : {}),
              name,
              kind,
              order: group?.order ?? data.groups.length,
            });
            onClose();
          }, "Group saved");
        }}
      >
        <Field label="Name">
          <input
            aria-label="Group name"
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </Field>
        <Field
          label="Type"
          hint="Changing the type also changes how existing transactions in this group are counted in reports."
        >
          <Select
            aria-label="Group type"
            value={kind}
            onValueChange={(value) => setKind(value as typeof kind)}
            options={[
              { value: "expense", label: "Expenses" },
              { value: "income", label: "Income" },
              { value: "transfer", label: "Transfers" },
            ]}
          />
        </Field>
        <div className="settings-dialog-actions">
          <Button type="button" disabled={task.busy} onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" tone="primary" disabled={task.busy}>
            Save group
          </Button>
        </div>
      </form>
    </Modal>
  );
}
