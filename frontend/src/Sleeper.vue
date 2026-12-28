<script setup lang="ts">
import Character from "./Character.vue";
import { characterFor } from "./characters";
defineProps<{ uid: number; animal?: string; asleep: boolean }>();
</script>
<template>
  <Character
    :character="characterFor(uid, animal)"
    :pose="asleep ? 'sleep' : 'idle'"
    :flip="uid === 2"
  />
</template>
