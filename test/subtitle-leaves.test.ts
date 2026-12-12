import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assTime, srtTime, assColor } from '../src/shared/subtitle-leaves.ts'

test('assTime：H:MM:SS.cc 厘秒', () => {
  assert.equal(assTime(0), '0:00:00.00')
  assert.equal(assTime(61.5), '0:01:01.50')
  assert.equal(assTime(3661.99), '1:01:01.99')
  // 99.995 厘秒进位到 100 时钳到 99，不产生非法的 .100
  assert.equal(assTime(1.9999), '0:00:01.99')
  assert.equal(assTime(-5), '0:00:00.00')
})

test('srtTime：HH:MM:SS,mmm 毫秒', () => {
  assert.equal(srtTime(0), '00:00:00,000')
  assert.equal(srtTime(61.5), '00:01:01,500')
  assert.equal(srtTime(3661.999), '01:01:01,999')
  assert.equal(srtTime(1.9999), '00:00:01,999')
})

test('assColor：#RRGGBB → &HAABBGGRR（BGRA 倒序）', () => {
  assert.equal(assColor('#FFFFFF'), '&H00FFFFFF')
  assert.equal(assColor('3c1053'), '&H0053103C')
  assert.equal(assColor('#a044ff'), '&H00FF44A0')
  // alpha：ASS 的 alpha 是不透明度的补（00=不透明），数值按十进制两位填充
  assert.equal(assColor('#a044ff', 64), '&H64FF44A0')
  // 非法输入回退白
  assert.equal(assColor('xyz'), '&H00FFFFFF')
  assert.equal(assColor('#12345'), '&H00FFFFFF')
})
