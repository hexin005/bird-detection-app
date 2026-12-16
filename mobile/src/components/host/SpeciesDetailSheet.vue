<script setup lang="ts">
// 鸟类详情底部弹层:供鸟类知识库(SpeciesGuide)与数据分析页(Analytics)复用。
// 在数据分析页点击条形统计图时原位弹出,关闭后留在原页面继续浏览统计图表。
import { computed } from 'vue'
import { LEVEL_META } from '../../data/speciesGuide'
import type { SpeciesKnowledge } from '../../types'

const props = defineProps<{
  species: SpeciesKnowledge | null
  recordsReady: boolean
  coverUrl: string
  coverLabel: string
}>()
const emit = defineEmits<{
  close: []
  imageError: [species: SpeciesKnowledge]
  viewAlarms: [species: SpeciesKnowledge]
}>()

const hasRecords = computed(() => !!props.species && (props.species.records.total > 0 || props.species.records.videos > 0))
const maxBucket = computed(() => Math.max(1, ...(props.species?.records.hour_buckets || [0])))
const barHeight = (n: number) => `${Math.round((n / maxBucket.value) * 100)}%`
const percent = (v: number | null) => v ? Math.round(v * 100) + '%' : '—'

function ago(ts: number | null): string {
  if (!ts) return '—'
  const diff = Date.now() / 1000 - ts
  if (diff < 60) return '刚刚'
  if (diff < 3600) return `${Math.floor(diff / 60)} 分钟前`
  if (diff < 86400) return `${Math.floor(diff / 3600)} 小时前`
  if (diff < 30 * 86400) return `${Math.floor(diff / 86400)} 天前`
  return new Date(ts * 1000).toLocaleDateString('zh-CN')
}

function previewCover() {
  if (props.coverUrl) uni.previewImage({ urls: [props.coverUrl], current: props.coverUrl })
}
</script>

<template>
  <view v-if="species" class="qh-mask qh-mask--bottom is-open" @click.self="emit('close')">
    <scroll-view scroll-y class="qh-sheet">
      <view class="qh-sheet__grab"/>
      <view class="qh-sheet__titlerow">
        <text class="qh-sheet__title">{{ species.name }} · {{ species.en }}</text>
        <button class="qh-iconbtn--sm" aria-label="关闭鸟类详情" @click="emit('close')">
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
        </button>
      </view>

      <view class="sg-big" :class="{ 'sg-big--empty': !coverUrl }" @click="previewCover">
        <image v-if="coverUrl" class="sg-big__img" :src="coverUrl" mode="aspectFill" @error="emit('imageError', species)"/>
        <svg v-else width="96" height="96" viewBox="0 0 52 52" class="sg-bird"><path d="M14 38 C11 24 22 17 30 19 C32 11 42 9 46 13 L52 15 46 19 C48 28 42 37 31 38 L22 43 24 37 Z"/><circle cx="38" cy="15" r="1.6" fill="#111"/></svg>
        <text v-if="coverUrl" class="sg-big__cap">{{ coverLabel }} · 点击查看大图</text>
      </view>

      <view class="sg-badges">
        <text class="sg-badge" :class="'sg-badge--' + species.level">{{ LEVEL_META[species.level].label }}</text>
        <text v-if="species.domestic_protection" class="sg-badge sg-badge--law">{{ species.domestic_protection }}</text>
        <text v-if="species.iucn_status" class="sg-badge sg-badge--law">IUCN {{ species.iucn_status }}</text>
      </view>

      <view class="sg-profile">
        <view class="sg-profile__item"><text class="sg-profile__k">学名</text><text class="sg-profile__v sg-profile__v--italic">{{ species.scientific_name || '—' }}</text></view>
        <view class="sg-profile__item"><text class="sg-profile__k">科属</text><text class="sg-profile__v">{{ species.family || '—' }}</text></view>
        <view class="sg-profile__item"><text class="sg-profile__k">食性</text><text class="sg-profile__v">{{ species.diet || '—' }}</text></view>
        <view class="sg-profile__item"><text class="sg-profile__k">活动时段</text><text class="sg-profile__v">{{ species.hours }}</text></view>
      </view>

      <!-- 本园记录:统计不可用时明确说明,不渲染成 0 -->
      <view class="sg-rec" :class="{ 'sg-rec--empty': !recordsReady || !hasRecords }">
        <text class="sg-sec__h">本园记录</text>
        <text v-if="!recordsReady" class="sg-rec__na">本园记录暂不可用（服务未连接）</text>
        <text v-else-if="!hasRecords" class="sg-rec__na">暂无本园记录</text>
        <template v-else>
          <view class="sg-rec__stats">
            <view class="sg-rec__stat"><text class="sg-rec__n">{{ species.records.total }}</text><text class="sg-rec__k">累计告警</text></view>
            <view class="sg-rec__stat"><text class="sg-rec__n">{{ species.records.pending }}</text><text class="sg-rec__k">待处理</text></view>
            <view class="sg-rec__stat"><text class="sg-rec__n">{{ species.records.videos }}</text><text class="sg-rec__k">档案视频</text></view>
            <view class="sg-rec__stat"><text class="sg-rec__n">{{ species.records.peak_count }}</text><text class="sg-rec__k">单帧峰值</text></view>
          </view>
          <view class="sg-rec__row"><text class="sg-rec__label">最近出现</text><text class="sg-rec__value">{{ ago(species.records.last_seen) }}</text></view>
          <view class="sg-rec__row"><text class="sg-rec__label">最佳置信度</text><text class="sg-rec__value">{{ percent(species.records.best_confidence) }}</text></view>
          <text class="sg-rec__hist-h">活动时段分布 · 历史告警按小时聚合</text>
          <view class="sg-bars">
            <view v-for="(n, h) in species.records.hour_buckets" :key="h" class="sg-bars__col">
              <view class="sg-bars__bar" :style="{ height: barHeight(n) }"/>
            </view>
          </view>
          <view class="sg-bars__axis"><text>0时</text><text>6时</text><text>12时</text><text>18时</text><text>23时</text></view>
        </template>
      </view>

      <view class="sg-sec"><text class="sg-sec__h">对果园的影响</text><text class="sg-sec__p">{{ species.harm }}</text></view>
      <view class="sg-sec"><text class="sg-sec__h">识别特征</text><text class="sg-sec__p">{{ species.traits }}</text></view>
      <view v-if="species.voice" class="sg-sec"><text class="sg-sec__h">鸣声特点</text><text class="sg-sec__p">{{ species.voice }}</text></view>
      <view v-if="species.ecology" class="sg-sec"><text class="sg-sec__h">生态价值</text><text class="sg-sec__p">{{ species.ecology }}</text></view>
      <view class="sg-sec"><text class="sg-sec__h">本园应对</text><text class="sg-sec__p">{{ species.advice }}</text></view>

      <view class="sg-sheetfoot">
        <text class="sg-sheetfoot__his">{{ recordsReady ? `本园历史告警 ${species.records.total} 条` : '本园历史告警暂不可用' }}</text>
        <view class="sg-sheetfoot__btn" @click="emit('viewAlarms', species)">查看该鸟告警</view>
      </view>
    </scroll-view>
  </view>
</template>

<style scoped>
.sg-bird{fill:var(--surface-card);opacity:.85}
.sg-badge{border:2px solid var(--ink-900);font-size:var(--text-2xs);font-weight:700;padding:0 6px;letter-spacing:1px;white-space:nowrap}
.sg-badge--high{background:var(--warn-bg);color:var(--warn-fg)}
.sg-badge--mid{background:var(--surface-card)}
.sg-badge--low{border-color:var(--neutral-line);color:var(--neutral-fg)}
.sg-badge--law{border-color:var(--neutral-line);color:var(--ink-600)}
.sg-big{height:150px;border-bottom:2px solid var(--ink-900);background:var(--surface-video);position:relative;display:flex;align-items:center;justify-content:center;overflow:hidden}
.sg-big--empty{background:var(--surface-sunken);background-image:var(--dither-light)}
.sg-big__img{width:100%;height:100%}
.sg-big__cap{position:absolute;bottom:0;left:0;right:0;background:var(--ink-900);color:var(--surface-card);font-size:var(--text-xs);padding:2px 8px;letter-spacing:1px}
.sg-badges{display:flex;flex-wrap:wrap;gap:6px;padding:9px 11px 0}
.sg-profile{display:grid;grid-template-columns:1fr 1fr;gap:8px 10px;padding:10px 11px 2px}
.sg-profile__item{border:1.5px solid var(--line-soft);padding:6px 8px;min-width:0}
.sg-profile__k{display:block;font-size:var(--text-2xs);letter-spacing:var(--tracking-caps);color:var(--ink-400);font-weight:700}
.sg-profile__v{display:block;font-size:var(--text-xs);color:var(--ink-800);margin-top:2px;line-height:var(--leading-snug);overflow-wrap:anywhere}
.sg-profile__v--italic{font-style:italic;font-family:var(--font-num)}
.sg-rec{border:2px solid var(--ink-900);background:var(--surface-sunken);margin:10px 11px 0;padding:8px 10px 10px}
.sg-rec--empty{border-style:dashed;box-shadow:none}
.sg-rec__na{display:block;font-size:var(--text-xs);color:var(--ink-400);padding:4px 0 2px}
.sg-rec__stats{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin-top:8px}
.sg-rec__stat{background:var(--surface-card);border:1.5px solid var(--line-soft);padding:5px 4px;text-align:center}
.sg-rec__n{display:block;font-family:var(--font-num);font-size:var(--text-lg);font-weight:700;color:var(--ink-900)}
.sg-rec__k{display:block;font-size:var(--text-2xs);color:var(--ink-400);margin-top:1px}
.sg-rec__row{display:flex;justify-content:space-between;font-size:var(--text-xs);margin-top:7px}
.sg-rec__label{color:var(--ink-400)}
.sg-rec__value{color:var(--ink-800);font-weight:700}
.sg-rec__hist-h{display:block;margin-top:10px;font-size:var(--text-2xs);font-weight:700;letter-spacing:var(--tracking-caps);color:var(--ink-400)}
.sg-bars{display:flex;align-items:flex-end;gap:2px;height:44px;margin-top:6px}
.sg-bars__col{flex:1;height:100%;display:flex;align-items:flex-end}
.sg-bars__bar{width:100%;background:var(--accent);min-height:1px}
.sg-bars__axis{display:flex;justify-content:space-between;font-size:var(--text-2xs);color:var(--ink-300);margin-top:3px;font-family:var(--font-num)}
.sg-sec{padding:9px 11px 0}
.sg-sec__h{display:block;font-size:var(--text-2xs);font-weight:700;letter-spacing:var(--tracking-caps);color:var(--ink-400);border-bottom:1px solid var(--line-soft);padding-bottom:2px;margin-bottom:4px}
.sg-sec__p{display:block;font-size:var(--text-sm);color:var(--ink-800);line-height:var(--leading-normal)}
.sg-sheetfoot{display:flex;align-items:center;gap:8px;border-top:2px dashed var(--line-soft);padding:12px 11px 22px;margin-top:10px}
.sg-sheetfoot__his{flex:1;font-size:var(--text-xs);color:var(--ink-500)}
.sg-sheetfoot__btn{border:2px solid var(--ink-900);background:var(--accent);color:var(--accent-fg);font-size:var(--text-sm);font-weight:700;padding:7px 11px;box-shadow:2px 2px 0 var(--shadow-ink);cursor:pointer}
</style>
