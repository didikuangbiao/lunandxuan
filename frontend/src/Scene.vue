<script setup lang="ts">
import { computed } from "vue";
import type { Mood } from "./store";
const p = defineProps<{
  moods: Mood[];
  hug: boolean;
  mail: boolean;
  names: string[];
  me: number;
}>();
defineEmits<{ tap: [id: number] }>();
const weather = computed(() =>
  [1, 2].map((i) => p.moods.find((m) => m.uid === i)?.weather ?? -1),
);
const icons = ["☀️", "🌤️", "☁️", "🌧️", "⛈️", "🌈", "🌙"];
</script>
<template>
  <div class="scene" :class="{ hug }">
    <svg
      viewBox="0 0 400 218"
      aria-hidden="true"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id="sky" x2="0" y2="1">
          <stop stop-color="#fdead5" />
          <stop offset="1" stop-color="#fff8e4" />
        </linearGradient>
        <linearGradient id="fur" x2="0" y2="1">
          <stop stop-color="#edb777" />
          <stop offset="1" stop-color="#d89057" />
        </linearGradient>
        <path
          id="cloud"
          d="M0 23Q-4 11 13 12C16 -5 42 -6 47 11Q65 8 65 23Z"
          fill="#fffdf3"
        />
        <g id="bloom">
          <path
            d="M0 0v10l-5 -4"
            fill="none"
            stroke="#889e68"
            stroke-width="2"
          />
          <path
            d="M0 0C-14 -2 -5 -10 0 -4C3 -12 11 -6 5 -2Q12 4 2 4Q-5 10 -5 2Z"
            fill="#fffef5"
          />
          <circle r="2.4" fill="#ffc04d" />
        </g>
        <path
          id="love"
          d="M0 8C-25 -6 -7 -19 0 -9C6 -20 26 -8 0 8"
          fill="#ee816e"
        />
        <g id="tree">
          <path d="M0 0C-46 0 -22 -64 -5 -79C14 -95 48 -3 0 0" fill="#b6c792" />
          <path
            d="M0 -60V10M0 -37l10 -10M0 -25l-12 -14"
            stroke="#879b63"
            fill="none"
            stroke-width="3"
            stroke-linecap="round"
          />
        </g>
      </defs>
      <rect width="400" height="218" fill="url(#sky)" />
      <circle cx="319" cy="46" r="26" fill="#ffcf77" />
      <use href="#cloud" x="22" y="26" />
      <use href="#cloud" x="310" y="47" />
      <use href="#cloud" transform="translate(104 15) scale(.55)" />
      <path d="M0 110Q65 73 217 140Q322 81 400 94V219H0" fill="#dfe4ad" />
      <use href="#tree" transform="translate(6 138)" />
      <use href="#tree" transform="translate(38 134) scale(.65)" />
      <g transform="translate(342 93)" stroke-linejoin="round">
        <path fill="#fffae6" d="M0 20L20 1L42 19V44H0Z" />
        <path
          fill="#fff4d9"
          stroke="#cc7b54"
          stroke-width="7"
          d="M-4 23L20 0L45 22M36 16V4"
        />
        <path fill="#be845b" d="M15 44v-12a5 5 0 0 1 10 0v12" />
      </g>
      <path d="M0 142Q92 112 244 138T400 124V220H0" fill="#c7d79c" />
      <path d="M0 171Q130 139 400 161V220H0" fill="#e0e6ae" />
      <g v-for="(x, i) in [12, 35, 62, 92, 305, 351, 383, 330, 48]" :key="i">
        <use
          href="#bloom"
          :transform="
            'translate(' +
            x +
            ' ' +
            [187, 156, 181, 145, 177, 150, 179, 193, 201][i] +
            ') scale(' +
            (i % 2 ? 0.72 : 1) +
            ')'
          "
        />
      </g>
      <ellipse cx="200" cy="172" rx="127" ry="11" fill="#94a767" opacity=".4" />
      <g
        v-for="(w, i) in weather"
        :key="i"
        :transform="'translate(' + (i ? 263 : 137) + ' 103)'"
      >
        <g
          :class="['pet', i ? 'bunny' : 'bear', 'w' + w]"
          stroke="#734831"
          stroke-linejoin="round"
          stroke-linecap="round"
          stroke-width="2.6"
          :fill="i ? '#fffcf1' : 'url(#fur)'"
        >
          <g v-for="k of [-1, 1]" :key="k" :transform="'scale(' + k + ' 1)'">
            <g v-if="i" transform="rotate(12 20 -30)">
              <ellipse cx="18" cy="-45" rx="14" ry="37" />
              <ellipse
                cx="18"
                cy="-50"
                rx="7"
                ry="24"
                fill="#f7bab1"
                stroke="none"
              />
            </g>
            <g v-else>
              <circle cx="35" cy="-30" r="18" />
              <circle cx="35" cy="-30" r="10" fill="#ac6d47" stroke="none" />
            </g>
          </g>
          <path d="M-31 25Q-47 70 -22 69H24Q45 61 29 25" />
          <ellipse
            v-for="k of [-1, 1]"
            :key="k"
            :cx="k * 24"
            cy="61"
            rx="13"
            ry="11"
          />
          <path
            d="M-31 28Q-36 45 24 40L36 49L33 34L30 25Z"
            :fill="i ? '#f7978b' : '#95b5a1'"
          />
          <g class="head">
            <path d="M-49 0C-44 -56 43 -55 49 0C59 52 -59 52 -49 0Z" />
            <g
              v-if="i"
              fill="#f38978"
              stroke-width="2"
              transform="translate(32 -31) rotate(15)"
            >
              <path d="M0 0Q-28 -20 -18 6Q-17 10 0 4Q23 19 18 -6Q16 -12 0 0" />
              <circle r="5" />
            </g>
            <ellipse
              v-if="!i"
              cy="16"
              rx="17"
              ry="13"
              fill="#ffdfb5"
              stroke="none"
            />
            <g v-for="k of [-1, 1]" :key="k" :transform="'scale(' + k + ' 1)'">
              <ellipse
                cx="32"
                cy="15"
                rx="9"
                ry="5"
                stroke="none"
                fill="#fa9586"
                opacity=".8"
              />
              <path v-if="w === 2 || w === 5" d="M14 5q4 5 9 0" fill="none" />
              <ellipse
                v-else
                class="eye"
                cx="19"
                cy="5"
                rx="3.7"
                ry="5"
                fill="#4d3025"
                stroke="none"
              />
              <path
                v-if="w === 3 || w === 4"
                d="M16 -6l7 -3M20 12q-6 9 1 8q5 -1 -1 -8"
                fill="#9edaf5"
                stroke-width="1.4"
              />
            </g>
            <ellipse cy="10" rx="4" ry="2.6" fill="#583626" stroke="none" />
            <path
              :d="
                w === 3 || w === 4
                  ? 'M-5 20q5 -7 10 0'
                  : 'M-8 16Q-5 22 0 15Q5 22 8 16M0 15V11'
              "
              fill="none"
              stroke-width="2"
            />
          </g>
          <rect
            v-if="w === 2 || w === 3 || w === 4"
            x="-41"
            :y="w === 4 ? 21 : 39"
            width="82"
            :height="w === 4 ? 50 : 31"
            rx="12"
            :fill="w === 4 ? '#a1bada' : w === 2 ? '#daab79' : '#ffdad2'"
          />
          <g v-if="w === 6" :fill="i ? '#dea065' : '#fff'">
            <circle cx="-9" cy="40" r="5" />
            <circle cx="9" cy="40" r="5" />
            <circle cy="49" r="13" />
            <path d="M-6 46h1m10 0h1M0 51h1" />
          </g>
          <g
            v-if="mail && i + 1 === me"
            transform="translate(0 51)"
            fill="#fff5d6"
            stroke-width="1.8"
          >
            <rect x="-23" y="-14" width="46" height="29" rx="3" />
            <path d="M-22 -12L0 4L22 -12" />
            <use href="#love" transform="scale(.43)" stroke="none" />
          </g>
          <ellipse
            v-for="k of [-1, 1]"
            :key="k"
            :cx="k * 25"
            cy="46"
            rx="9"
            ry="12"
          />
          <use v-if="w === 5" href="#love" x="-44" y="-46" stroke="none" />
        </g>
      </g>
      <use href="#love" class="heart" x="200" y="75" />
      <path
        d="M181 65l-6 -4m46 4l6 -4"
        stroke="#e99676"
        stroke-width="3"
        stroke-linecap="round"
      />
    </svg>
    <button
      v-for="(w, i) in weather"
      :key="i"
      :class="'animal a' + i"
      @click="$emit('tap', i + 1)"
      :aria-label="i + 1 === me ? '设置心情' : '抱抱对方'"
    >
      <span
        >{{ w < 0 ? "" : icons[w] }} {{ names[i] }}
        {{ i + 1 === me ? "· 我" : "" }}</span
      >
    </button>
  </div>
</template>
