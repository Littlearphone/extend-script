<template>
  <div class="nihility-config-item">
    <Switch label="注入配置" v-model="injectConfig"/>
  </div>
  <div class="nihility-config-item" v-if="injectConfig">
    <Switch label="网页全屏" v-model="fullWebScreen"/>
  </div>
  <div class="nihility-config-item">
    <Switch label="播放选路（换更快的镜像）" v-model="playbackRouting"/>
  </div>
  <div class="nihility-config-item" v-if="injectConfig && speedAdjustable">
    <Slider label="倍数播放" v-model="playbackRate" step="0.05" min="0.5" max="5">
      <template #tips="{value}">
        {{ parseFloat(value).toFixed(2) }}x
      </template>
    </Slider>
  </div>
  <div class="nihility-config-item" v-if="showDownload">
    <button class="nihility-download-entry" @click="emit('open-download')">{{ downloadText }}</button>
  </div>
</template>
<script setup>
import Slider from './Slider.vue'
import Switch from './Switch.vue'

const emit = defineEmits(['open-download'])
const injectConfig = defineModel('injectConfig', { default: false })
const fullWebScreen = defineModel('fullWebScreen', { default: false })
const playbackRouting = defineModel('playbackRouting', { default: false })
const playbackRate = defineModel('playbackRate', { default: 1.25 })

defineProps({
  speedAdjustable: Boolean,
  showDownload: Boolean,
  downloadText: String,
})
</script>
<style lang="scss" scoped>
.nihility-download-entry {
  width: 100%;
  color: #fff;
  cursor: pointer;
  font-size: 14px;
  padding: .45em 1.1em;
  border-radius: 6px;
  border: 1px solid transparent;
  background-color: #409eff;

  &:hover {
    background-color: #66b1ff;
  }
}
</style>
