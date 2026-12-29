import { useState, type ReactNode } from "react";
import type { QueryKey } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useSaving } from "@/hooks/use-saving";
import { sceneTime, type Scene } from "@/lib/content";
import { saveContentPost, type ContentPost } from "@/lib/content.functions";
import { addDays } from "@/lib/india-week";

/** All the words of a post, with its day and time. Saving makes it a draft again. */
export function PostEditor({
  post,
  week,
  queryKey,
  onClose,
}: {
  post: ContentPost;
  week: string;
  queryKey: QueryKey;
  onClose: () => void;
}) {
  const save = useServerFn(saveContentPost);
  const [words, setWords] = useState({
    captionAr: post.captionAr,
    captionEn: post.captionEn,
    visual: post.visual,
    hashtags: post.hashtags.join(" "),
    scenes: post.scenes,
    sticker: post.sticker,
    postOn: post.postOn,
    postTime: post.postTime,
  });
  const change = (part: Partial<typeof words>) => setWords((now) => ({ ...now, ...part }));
  const changeScene = (index: number, part: Partial<Scene>) =>
    change({ scenes: words.scenes.map((s, i) => (i === index ? { ...s, ...part } : s)) });
  const saving = useSaving(queryKey, () => save({ data: { id: post.id, ...words } }), onClose);
  const id = (name: string) => `${name}-${post.id}`;
  const area = (
    name: "captionAr" | "captionEn" | "visual",
    label: string,
    rows: number,
    dir: "rtl" | "ltr" = "ltr",
  ) => (
    <Field id={id(name)} label={label}>
      <Textarea
        id={id(name)}
        dir={dir}
        rows={rows}
        value={words[name]}
        onChange={(e) => change({ [name]: e.target.value })}
      />
    </Field>
  );
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        saving.mutate();
      }}
    >
      {area("captionAr", "Arabic caption", 6, "rtl")}
      {area("captionEn", "English meaning", 5)}
      <Field id={id("hashtags")} label="Hashtags">
        <Input
          id={id("hashtags")}
          dir="auto"
          value={words.hashtags}
          onChange={(e) => change({ hashtags: e.target.value })}
        />
      </Field>
      {words.sticker ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {(["ar", "en"] as const).map((language) => (
            <Field
              key={language}
              id={id(`sticker-${language}`)}
              label={language === "ar" ? "Sticker question, Arabic" : "Sticker question, English"}
            >
              <Input
                id={id(`sticker-${language}`)}
                dir={language === "ar" ? "rtl" : "ltr"}
                maxLength={200}
                value={words.sticker?.[language] ?? ""}
                onChange={(e) =>
                  change({
                    sticker: { ar: "", en: "", ...words.sticker, [language]: e.target.value },
                  })
                }
              />
            </Field>
          ))}
        </div>
      ) : null}
      {words.scenes.map((scene, i) => (
        <fieldset key={i} className="space-y-3 rounded-lg bg-muted p-3">
          <legend className="float-left mb-2 w-full text-sm font-medium">
            Scene {i + 1}, {sceneTime(i, words.scenes.length)}
          </legend>
          {(
            [
              ["show", "On the screen"],
              ["ar", "Said in Arabic"],
              ["en", "English meaning"],
            ] as const
          ).map(([part, label]) => (
            <Field key={part} id={id(`scene-${i}-${part}`)} label={label}>
              <Textarea
                id={id(`scene-${i}-${part}`)}
                rows={2}
                dir={part === "ar" ? "rtl" : "ltr"}
                className="bg-background"
                value={scene[part]}
                onChange={(e) => changeScene(i, { [part]: e.target.value })}
              />
            </Field>
          ))}
        </fieldset>
      ))}
      {area("visual", "Suggested visual", 3)}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field id={id("day")} label="Day">
          <Input
            id={id("day")}
            type="date"
            required
            min={week}
            max={addDays(week, 6)}
            value={words.postOn}
            onChange={(e) => change({ postOn: e.target.value })}
          />
        </Field>
        <Field id={id("time")} label="Time (Gulf)">
          <Input
            id={id("time")}
            type="time"
            required
            value={words.postTime}
            onChange={(e) => change({ postTime: e.target.value })}
          />
        </Field>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="h-11 sm:h-9" disabled={saving.isPending}>
          {saving.isPending ? <Loader2 className="animate-spin" /> : null} Save
        </Button>
        <Button type="button" size="sm" variant="ghost" className="h-11 sm:h-9" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  return (
    <div className="clear-both space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}
