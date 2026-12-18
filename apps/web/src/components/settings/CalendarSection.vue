<script setup lang="ts">
// Settings > Calendar: where to find the calendar subscription (also in the Calendar page's three-dot menu). The row opens the same sheet.
import { ref } from "vue";
import Icon from "../Icon.vue";
import CalendarFeedSheet from "../CalendarFeedSheet.vue";

const open = ref(false);
</script>

<template>
  <div class="stack">
    <div class="card">
      <div class="li click" role="button" tabindex="0" @click="open = true" @keydown.enter="open = true"><div class="grow"><div class="t">Subscribe in your calendar app</div><div class="s">Show your Motus calendar in Google, Apple or Outlook Calendar</div></div><Icon name="right" :size="16" class="muted" /></div>
    </div>
    <CalendarFeedSheet v-if="open" @close="open = false" />
  </div>
</template>
