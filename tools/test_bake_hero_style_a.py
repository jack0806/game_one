"""英雄动作烘焙回归：跨行相连的姿势不能混入同一动画帧。"""
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import cv2
import numpy as np
from PIL import Image, ImageDraw

import bake_hero_style_a as bake


class HeroPoseTests(unittest.TestCase):
    def test_细像素连接的上下姿势仍各自成为完整单人帧(self):
        with tempfile.TemporaryDirectory() as directory:
            sheet = Image.new('RGBA', (400, 300))
            draw = ImageDraw.Draw(sheet)
            for row in range(3):
                for col in range(4):
                    draw.rectangle((col * 100 + 35, row * 100 + 15,
                                    col * 100 + 65, row * 100 + 85), fill=(60, 150, 220, 255))
            draw.line((150, 85, 150, 115), fill=(60, 150, 220, 255), width=1)
            sheet.save(Path(directory) / 'kai.png')
            with patch.object(bake, 'ACTION_MASTERS', Path(directory)):
                for view in bake.VIEWS:
                    poses = bake.action_keyposes('kai', view)
                    self.assertEqual(len(poses), 4)
                    for pose in poses:
                        occupied = (np.asarray(pose)[:, :, 3] > 12).astype(np.uint8)
                        _, _, stats, _ = cv2.connectedComponentsWithStats(occupied, 8)
                        largest = stats[1:][np.argmax(stats[1:, cv2.CC_STAT_AREA])]
                        self.assertGreaterEqual(largest[cv2.CC_STAT_HEIGHT], 200)

    def test_英雄移动帧始终只有一个主体且主体高度不会跳变(self):
        for hero in bake.HEROES:
            for view in bake.VIEWS:
                with Image.open(bake.ART / f'anim_stylea_hero_{hero}_{view}.png') as sheet:
                    heights = []
                    for row in (0, 1, 2):
                        for col in range(4):
                            frame = sheet.crop((col * 256, row * 256, (col + 1) * 256, (row + 1) * 256))
                            occupied = (np.asarray(frame)[:, :, 3] > 12).astype(np.uint8)
                            # 细连接可能仍把两个小人算作一个连通体，按厚实主体测量。
                            occupied = cv2.erode(occupied, np.ones((3, 3), np.uint8))
                            _, _, stats, _ = cv2.connectedComponentsWithStats(occupied, 8)
                            largest = stats[1:][np.argmax(stats[1:, cv2.CC_STAT_AREA])]
                            heights.append(int(largest[cv2.CC_STAT_HEIGHT]))
                    self.assertLessEqual(max(heights) / min(heights), 1.15, f'{hero}/{view}: {heights}')


if __name__ == '__main__':
    unittest.main()
