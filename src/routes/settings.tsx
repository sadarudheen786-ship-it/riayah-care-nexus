import { createFileRoute, Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import {
  Bot,
  Building2,
  ChevronRight,
  Gift,
  Copy,
  HeartPulse,
  Instagram,
  Landmark,
  Megaphone,
  MessageCircleQuestion,
  Palette,
  Phone,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/components/common/PageHeader";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { getMyProfile } from "@/lib/me.functions";
import {
  addStaffMember,
  listStaff,
  newStaffLoginLink,
  updateStaffMember,
  type StaffMember,
} from "@/lib/staff.functions";
import { STAFF_ROLE_CHOICES, type StaffRole } from "@/lib/auth-access";
import {
  listHospitalContacts,
  removeHospitalContact,
  saveHospitalContact,
  type HospitalContact,
} from "@/lib/hospital-referral.functions";

export const Route = createFileRoute("/settings")({
  head: () => ({
    meta: [
      { title: "Settings — RiayahOS" },
      { name: "description", content: "Staff logins and workspace settings." },
      { property: "og:title", content: "Settings — RiayahOS" },
      { property: "og:description", content: "Staff logins and workspace settings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: SettingsPage,
});

function roleLabel(role: StaffRole | null) {
  return STAFF_ROLE_CHOICES.find((c) => c.value === role)?.label ?? "No role";
}

const SETTINGS_PAGES = [
  {
    to: "/settings/agents",
    icon: Bot,
    title: "Agents and answers (FAQ)",
    about: "Switch the agents on or off, set the follow-up days, and check the answers they use.",
  },
  {
    to: "/settings/brand",
    icon: Palette,
    title: "Brand",
    about: "The name, the tagline and the words that drafts are checked against.",
  },
  {
    to: "/settings/calls",
    icon: Phone,
    title: "Calls and Google Calendar",
    about: "The hours when patients can have a call with you, and your calendar.",
  },
  {
    to: "/settings/greetings",
    icon: Gift,
    title: "Greetings and message templates",
    about: "Ramadan, Eid and national days, the batches to approve, and the texts for Meta.",
  },
  {
    to: "/settings/ads",
    icon: Megaphone,
    title: "Ad costs",
    about: "What each ad or campaign costs a day, for the Funnel.",
  },
  {
    to: "/settings/finance",
    icon: Wallet,
    title: "Finance and invoices",
    about: "Your business and bank details, invoice numbers, tax and exchange rates.",
  },
  {
    to: "/settings/embassies",
    icon: Landmark,
    title: "Embassy contacts",
    about: "Who staff call for a patient's country after a serious complication.",
  },
  {
    to: "/settings/assistant",
    icon: MessageCircleQuestion,
    title: "Assistant numbers",
    about: "Which phones may ask the CRM questions on WhatsApp, and what was asked.",
  },
  {
    to: "/settings/social",
    icon: Instagram,
    title: "Instagram and Facebook",
    about: "Connects the messages of the Instagram account and the Facebook Page.",
  },
  {
    to: "/settings/health",
    icon: HeartPulse,
    title: "System health",
    about: "Whether WhatsApp, email, the timer, AI and the database work, and the nightly backup.",
  },
] as const;

function SettingsPage() {
  const fetchProfile = useServerFn(getMyProfile);
  const profile = useQuery({
    queryKey: ["my-profile"],
    queryFn: () => fetchProfile(),
    staleTime: 5 * 60_000,
  });

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="System" title="Settings" subtitle="Staff logins and who can see what." />
      {profile.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : profile.data?.isAdmin ? (
        <>
          {SETTINGS_PAGES.map(({ to, icon: Icon, title, about }) => (
            <Link
              key={to}
              to={to}
              className="surface-card flex min-h-11 items-center gap-3 px-5 py-4 hover:text-primary"
            >
              <Icon className="h-4 w-4 shrink-0 text-primary" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{title}</span>
                <span className="block text-[13px] text-muted-foreground">{about}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            </Link>
          ))}
          <StaffSection />
          <HospitalsSection />
        </>
      ) : (
        <div className="rounded-lg border border-border bg-card p-5 text-sm text-muted-foreground">
          Only the admin can manage staff and settings.
        </div>
      )}
    </div>
  );
}

function StaffSection() {
  const queryClient = useQueryClient();
  const fetchStaff = useServerFn(listStaff);
  const add = useServerFn(addStaffMember);
  const relink = useServerFn(newStaffLoginLink);
  const update = useServerFn(updateStaffMember);

  const staff = useQuery({ queryKey: ["staff"], queryFn: () => fetchStaff() });
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [jobTitle, setJobTitle] = useState("");
  const [role, setRole] = useState<StaffRole>("coordinator");
  const [link, setLink] = useState<{ name: string; url: string } | null>(null);

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["staff"] });
    void queryClient.invalidateQueries({ queryKey: ["coordinators"] });
  };

  const addMutation = useMutation({
    mutationFn: () =>
      add({
        data: {
          fullName,
          email,
          phone: phone || undefined,
          jobTitle: jobTitle || undefined,
          role,
          appOrigin: window.location.origin,
        },
      }),
    onSuccess: (result) => {
      toast.success(result.message);
      setLink({ name: fullName, url: result.link });
      setFullName("");
      setEmail("");
      setPhone("");
      setJobTitle("");
      setRole("coordinator");
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const relinkMutation = useMutation({
    mutationFn: (member: StaffMember) =>
      relink({ data: { staffId: member.id, appOrigin: window.location.origin } }).then(
        (result) => ({ ...result, name: member.name }),
      ),
    onSuccess: (result) => setLink({ name: result.name, url: result.link }),
    onError: (error: Error) => toast.error(error.message),
  });

  const updateMutation = useMutation({
    mutationFn: (input: { staffId: string; role?: StaffRole; isActive?: boolean }) =>
      update({ data: input }),
    onSuccess: (result) => {
      toast.success(result.message);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  function handleAdd(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    addMutation.mutate();
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      toast.success("Link copied. Send it to them on WhatsApp.");
    } catch {
      toast.error("Copy failed. Select the link and copy it.");
    }
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
      <section className="rounded-lg border border-border bg-card p-5">
        <div className="flex items-center gap-2">
          <Users className="h-4 w-4 text-primary" />
          <h2 className="font-display text-base font-semibold">Staff</h2>
        </div>
        <p className="mt-1 text-xs text-muted-foreground">
          Staff see leads, patients and follow-ups. Only admins see Finance and this page.
        </p>

        {staff.isLoading && <p className="mt-4 text-sm text-muted-foreground">Loading…</p>}
        {staff.error && (
          <p className="mt-4 text-sm text-destructive">{(staff.error as Error).message}</p>
        )}
        <ul className="mt-4 divide-y divide-border">
          {(staff.data ?? []).map((member) => (
            <li key={member.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-sm font-medium">
                  {member.name}
                  {member.isMe && <Badge variant="secondary">You</Badge>}
                  {!member.isActive && <Badge variant="destructive">Login off</Badge>}
                  {member.isActive && member.hasLogin && !member.lastLoginAt && (
                    <Badge variant="outline">Not signed in yet</Badge>
                  )}
                </div>
                <div className="truncate text-xs text-muted-foreground">
                  {[member.email, member.jobTitle, member.phone].filter(Boolean).join(" · ") ||
                    "No details"}
                </div>
              </div>
              <Select
                value={member.role ?? undefined}
                disabled={member.isMe || !member.hasLogin || updateMutation.isPending}
                onValueChange={(value) =>
                  updateMutation.mutate({ staffId: member.id, role: value as StaffRole })
                }
              >
                <SelectTrigger className="h-8 w-44">
                  <SelectValue placeholder={roleLabel(member.role)} />
                </SelectTrigger>
                <SelectContent>
                  {STAFF_ROLE_CHOICES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {!member.isMe && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!member.email || relinkMutation.isPending}
                    onClick={() => relinkMutation.mutate(member)}
                  >
                    New login link
                  </Button>
                  <Button
                    variant={member.isActive ? "ghost" : "outline"}
                    size="sm"
                    disabled={updateMutation.isPending}
                    onClick={() =>
                      updateMutation.mutate({ staffId: member.id, isActive: !member.isActive })
                    }
                  >
                    {member.isActive ? "Turn login off" : "Turn login on"}
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      </section>

      <div className="space-y-6">
        <section className="rounded-lg border border-border bg-card p-5">
          <div className="flex items-center gap-2">
            <UserPlus className="h-4 w-4 text-primary" />
            <h2 className="font-display text-base font-semibold">Add staff member</h2>
          </div>
          <form className="mt-4 space-y-3" onSubmit={handleAdd}>
            <div className="space-y-1.5">
              <Label htmlFor="staff-name">Full name</Label>
              <Input
                id="staff-name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                required
                minLength={2}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="staff-email">Email (their login ID)</Label>
              <Input
                id="staff-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="staff-phone">Phone</Label>
                <Input id="staff-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="staff-title">Job title</Label>
                <Input
                  id="staff-title"
                  value={jobTitle}
                  onChange={(e) => setJobTitle(e.target.value)}
                  placeholder="Coordinator"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Access</Label>
              <Select value={role} onValueChange={(value) => setRole(value as StaffRole)}>
                <SelectTrigger className="h-9">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STAFF_ROLE_CHOICES.map((choice) => (
                    <SelectItem key={choice.value} value={choice.value}>
                      {choice.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                {STAFF_ROLE_CHOICES.find((c) => c.value === role)?.hint}
              </p>
            </div>
            <Button type="submit" className="w-full" disabled={addMutation.isPending}>
              {addMutation.isPending ? "Adding…" : "Add and create login link"}
            </Button>
          </form>
        </section>

        {link && (
          <section className="rounded-lg border border-primary/40 bg-primary/5 p-5">
            <h3 className="text-sm font-semibold">Login link for {link.name}</h3>
            <p className="mt-1 text-xs text-muted-foreground">
              Send this to them privately (WhatsApp is fine). They open it once, set their own
              password, then sign in with their email. The link works once and expires; make a new
              one from the staff list if needed.
            </p>
            <Input
              className="mt-3 text-xs"
              readOnly
              value={link.url}
              onFocus={(e) => e.target.select()}
            />
            <div className="mt-3 flex gap-2">
              <Button size="sm" onClick={() => void copyLink()}>
                <Copy className="h-4 w-4" /> Copy link
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setLink(null)}>
                Done
              </Button>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}

function HospitalsSection() {
  const queryClient = useQueryClient();
  const fetchHospitals = useServerFn(listHospitalContacts);
  const save = useServerFn(saveHospitalContact);
  const remove = useServerFn(removeHospitalContact);
  const hospitals = useQuery({ queryKey: ["hospital-contacts"], queryFn: () => fetchHospitals() });
  const [editing, setEditing] = useState<HospitalContact | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [city, setCity] = useState("");

  const reset = () => {
    setEditing(null);
    setName("");
    setEmail("");
    setCity("");
  };
  const startEdit = (h: HospitalContact) => {
    setEditing(h);
    setName(h.name);
    setEmail(h.deskEmail ?? "");
    setCity(h.city ?? "");
  };
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["hospital-contacts"] });
    void queryClient.invalidateQueries({ queryKey: ["hospital-profiles"] });
  };

  const saveMutation = useMutation({
    mutationFn: () => save({ data: { id: editing?.id, name, email, city: city || undefined } }),
    onSuccess: (result) => {
      toast.success(result.message);
      reset();
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });
  const removeMutation = useMutation({
    mutationFn: (id: string) => remove({ data: { id } }),
    onSuccess: (result) => {
      toast.success(result.message);
      refresh();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    saveMutation.mutate();
  }

  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <div className="flex items-center gap-2">
        <Building2 className="h-4 w-4 text-primary" />
        <h2 className="font-display text-base font-semibold">Hospitals</h2>
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Partner hospitals and where "Send to hospital" emails go: the hospital's medical-opinions
        contact, else its own email. Open "Edit profile" for photos, specialties, contacts and the
        commission.
      </p>
      <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <ul className="divide-y divide-border">
          {hospitals.isLoading && <li className="py-2 text-sm text-muted-foreground">Loading…</li>}
          {(hospitals.data ?? []).map((h) => (
            <li key={h.id} className="flex flex-wrap items-center gap-3 py-3">
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium">{h.name}</div>
                <div className="truncate text-xs text-muted-foreground">
                  {[h.email ?? "No email yet", h.city].filter(Boolean).join(" · ")}
                </div>
              </div>
              <Button asChild size="sm" variant="outline">
                <Link to="/settings/hospitals/$hospitalId" params={{ hospitalId: h.id }}>
                  Edit profile
                </Link>
              </Button>
              <Button asChild size="sm" variant="ghost">
                <Link to="/hospitals/$hospitalId" params={{ hospitalId: h.id }}>
                  View
                </Link>
              </Button>
              <Button size="sm" variant="ghost" onClick={() => startEdit(h)}>
                Quick edit
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={removeMutation.isPending}
                onClick={() => removeMutation.mutate(h.id)}
              >
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <form className="space-y-3" onSubmit={handleSave}>
          <h3 className="text-sm font-semibold">
            {editing ? `Edit ${editing.name}` : "Add hospital"}
          </h3>
          <div className="space-y-1.5">
            <Label htmlFor="hospital-name">Hospital name</Label>
            <Input
              id="hospital-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              minLength={2}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hospital-email">Hospital email</Label>
            <Input
              id="hospital-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hospital-city">City</Label>
            <Input
              id="hospital-city"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="Kochi"
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" disabled={saveMutation.isPending}>
              {saveMutation.isPending ? "Saving…" : editing ? "Save changes" : "Add hospital"}
            </Button>
            {editing && (
              <Button type="button" variant="ghost" onClick={reset}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      </div>
    </section>
  );
}
