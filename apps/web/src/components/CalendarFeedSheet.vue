<script setup lang="ts">
// Subscribe to the Calendar in another calendar app (M-316): a private link (an .ics feed) that Google, Apple or Outlook
// Calendar keeps up to date by itself, and a one-off .ics download. The link is off until made; Reset link makes a new one
// and the old one stops; Turn off removes it. The server holds it (apps/server/src/calendarFeed.ts). An account on this device
// alone (no server) has no link to offer: it only downloads a copy, made from the data on the device like the server makes its own.
import { computed, ref } from "vue";
import { useQuery } from "@tanstack/vue-query";
import { buildCalendarIcs } from "@motus/shared";
import { api, server } from "../api/client";
import { isLocalAccount } from "../core/session";
import { saveFile } from "../core/saveFile";
import { confirm } from "../core/ask";
import { toast, toastError } from "../core/toast";
import Sheet from "./Sheet.vue";

const emit = defineEmits<{ close: [] }>();
const tz = () => new Date().getTimezoneOffset();
// undefined until known; true for an account that lives on this device only
const local = ref<boolean | undefined>(undefined);
isLocalAccount().then((v) => { local.value = v; });
const feed = useQuery({ queryKey: ["calendar-feed"], queryFn: () => api.get<{ token: string | null }>("/calendar-feed"), enabled: computed(() => local.value === false) });
const busy = ref(false);
const base = server.value.base || location.origin;
const link = computed(() => (feed.data.value?.token ? `${base}/api/calendar-feed/${feed.data.value.token}.ics` : ""));
// an address only this network opens (a .local name, a home or Tailscale number): Google Calendar reads from its own servers and can't reach it
const homeOnly = /^(localhost|.+\.(local|lan|home|internal)|[^.]+|127\..+|10\..+|192\.168\..+|172\.(1[6-9]|2\d|3[01])\..+|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\..+)$/i.test(new URL(base).hostname);

async function run(fn: () => Promise<unknown>) {
  busy.value = true;
  try { await fn(); await feed.refetch(); } catch (e) { toastError(e); } finally { busy.value = false; }
}
const make = () => run(() => api.post("/calendar-feed", { tz: tz() }));
async function copy() {
  try { await navigator.clipboard.writeText(link.value); toast("Link copied"); } catch { toast("Couldn't copy. Select the link and copy it."); }
}
async function reset() {
  if (!(await confirm("Reset the link?", { text: "The old link stops working. Add the new one in your calendar app.", ok: "Reset link", danger: true }))) return;
  await make(); toast("New link made");
}
async function off() {
  if (!(await confirm("Turn off the link?", { text: "Your calendar app stops getting updates.", ok: "Turn off", danger: true }))) return;
  await run(() => api.del("/calendar-feed")); toast("Link turned off");
}
async function download() {
  busy.value = true;
  try { await saveFile(new Blob([await buildCalendarIcs((path, query) => api.get(path, query), tz())], { type: "text/calendar" }), "motus-calendar.ics"); }
  catch (e) { toastError(e); } finally { busy.value = false; }
}
</script>

<template>
  <Sheet title="Subscribe in your calendar app" @close="emit('close')">
    <div class="cf">
      <p v-if="local" class="tiny">A link that keeps your calendar app up to date needs a Motus server. Without one, download a copy and open it in your calendar app. It shows what is in your calendar now.</p>
      <p v-else class="tiny">Everything in your Motus calendar shows in your own calendar app, and stays up to date.</p>
      <div v-if="link" class="fld"><label for="cf-link">Calendar link</label><input id="cf-link" :value="link" readonly @focus="($event.target as HTMLInputElement).select()" /></div>
      <div v-if="link" class="cf-how">
        <p class="tiny">Paste it into Google Calendar (Other calendars, From URL), Apple Calendar (File, New Calendar Subscription) or Outlook (Add calendar, Subscribe from web).</p>
        <p v-if="homeOnly" class="tiny">This address only opens on your own network, so Google Calendar can't reach it.</p>
      </div>
      <div v-if="local === false" class="card">
        <div class="li"><div class="grow"><div class="t">Download .ics</div><div class="s">One copy to import, no updates</div></div><button class="btn o s" :disabled="busy" @click="download">Download .ics</button></div>
        <div v-if="link" class="li"><div class="grow"><div class="t">Reset link</div><div class="s">Makes a new link, the old one stops</div></div><button class="btn o s" :disabled="busy" @click="reset">Reset link</button></div>
        <div v-if="link" class="li"><div class="grow"><div class="t">Turn off</div><div class="s">Removes the link</div></div><button class="btn o s" :disabled="busy" @click="off">Turn off</button></div>
      </div>
    </div>
    <template #foot><button class="btn o" @click="emit('close')">Close</button><button v-if="local" class="btn" :disabled="busy" @click="download">Download .ics</button><button v-else-if="link" class="btn" @click="copy">Copy link</button><button v-else class="btn" :disabled="busy || feed.isPending.value || local === undefined" @click="make">Create link</button></template>
  </Sheet>
</template>

<style scoped>
/* one even gap between the blocks; the two hint lines sit closer together */
.cf { display: grid; gap: 14px; }
.cf > * { margin: 0; }
.cf-how { display: grid; gap: 6px; }
.cf-how > p { margin: 0; }
</style>
