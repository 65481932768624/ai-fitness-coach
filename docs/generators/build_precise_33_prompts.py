#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
build_precise_33_prompts.py
---------------------------
彻底废弃旧版家族模板复用写法！
为 D:\健身视频 对应的全部 33 个精选动作，逐一手工编写独一无二的：
  1. 首帧（起始位）纯英文高精度解剖 Prompt（明确固定机位、精确体位/器材接触点、四肢空间坐标、起始未点亮冷灰肌群）
  2. 尾帧（顶峰收缩位）图生图强位移改写 Prompt（开头直接下达 DRAMATIC POSE CHANGE + 明确 FROM -> TO 空间位移 + NO LONGER 反面约束 + 顶峰珊瑚红肌肉发光对比）
  3. 首尾帧 5s 循环 3D 演示视频 Prompt（纯英文，明确器械联动轨迹与固定机位，零混杂中文括号）

同时做自动化质检：确保 33 个动作的首帧/尾帧描述全部唯一、英文 Prompt 区块 0 中文字符混入、每个尾帧均含明确反面位移约束。
"""

from __future__ import annotations
import json
import re
import shutil
from pathlib import Path

ROOT = Path(r"E:\dev-tools\fitness-coach\source-code")
DEMO_DIR = Path(r"E:\dev-tools\fitness-coach\demo-keyframes")
DEMO_DIR.mkdir(parents=True, exist_ok=True)

CAL = json.loads((ROOT / "docs/calibration/33-video-empirical-calibration.json").read_text(encoding="utf-8"))
ENRICHED = {x["id"]: x for x in json.loads((ROOT / "docs/data/enriched-exercises-149.json").read_text(encoding="utf-8"))}

STYLE_BASE = (
    "Clean medical-grade 3D anatomical fitness demonstration still on a pure seamless studio white background (#FFFFFF), "
    "16:9 widescreen, locked stationary 50mm studio lens, crisp shadowless clinical lighting. "
    "Sleek matte light-silver-grey sculpted male anatomical athletic figure with realistic muscular topography, "
    "wearing only matte dark-charcoal athletic compression shorts, matte charcoal-black modern gym equipment."
)

# 全部 33 个动作逐一手工定制（零模板复用！）
# tuple fields:
#   camera_en, equip_en, muscles_en, start_pose_en, peak_pose_en, no_longer_en, motion_en
SPECS: dict[str, dict[str, str]] = {
    "machine-press": {
        "delta_zh": "把手拉回胸侧(屈肘75°) → 双臂水平前推45cm近伸直",
        "camera_en": "locked three-quarter front-right studio view",
        "equip_en": "vertical seated chest press machine with cushioned backrest and dual side lever handles",
        "muscles_en": "middle pectoralis major, with anterior deltoids and triceps secondary",
        "start_pose_en": (
            "seated upright with back firmly pressed against the vertical seat pad, feet flat on the floor, "
            "gripping both machine handles pulled ALL THE WAY BACK tight beside the mid-chest, elbows sharply bent at 75 degrees pointing slightly downward (55 degrees below shoulder line), "
            "forearms horizontal, chest lifted proud and shoulder blades retracted"
        ),
        "peak_pose_en": (
            "BOTH ARMS NOW PUSHED ALL THE WAY FORWARD horizontally in front of the chest, extending the machine lever handles 45 cm forward away from the torso, "
            "elbows straightened to a soft 160-degree bend, hands centered directly in front of the sternum while back stays firmly glued to the seat pad"
        ),
        "no_longer_en": "arms are NO LONGER bent at the sides of the chest and handles are NO LONGER pulled back near the ribcage",
        "motion_en": "smoothly pushes both seated chest press machine handles straight forward until arms are nearly extended, pauses 1 second at peak pectoral squeeze, then slowly returns handles back to mid-chest level",
    },
    "pec-deck": {
        "delta_zh": "双臂大字向两侧张开170° → 双手向前合拢于胸前中线",
        "camera_en": "locked three-quarter front-left studio view",
        "equip_en": "seated pec deck butterfly fly machine with vertical backrest and twin curved vertical lever arms",
        "muscles_en": "inner and middle pectoralis major",
        "start_pose_en": (
            "seated upright facing forward with upper back flat on the pad, BOTH ARMS OPENED WIDE OUT TO THE LEFT AND RIGHT SIDES (170 degrees apart in a wide T-shape hugging arc), "
            "hands gripping the wide-open vertical lever handles far out beyond shoulder width, elbows slightly bent at 145 degrees, chest deeply stretched open"
        ),
        "peak_pose_en": (
            "BOTH ARMS NOW SWEPT ALL THE WAY INWARD TOGETHER directly in front of the chest centerline so the two vertical lever handles and both hands nearly TOUCH together right in front of the sternum, "
            "maintaining a gentle curved hugging arc at the elbows while the chest squeezes tightly inward"
        ),
        "no_longer_en": "arms are NO LONGER spread wide out to the sides and the lever handles are NO LONGER separated apart",
        "motion_en": "sweeps both pec deck lever arms smoothly inward in a wide hugging arc until hands nearly touch at midline, squeezes inner chest for 1 second, then opens arms back wide under slow 3-second control",
    },
    "db-press": {
        "delta_zh": "仰卧哑铃下放至胸外侧(屈肘75°) → 垂直高举45cm于胸正上方",
        "camera_en": "locked three-quarter front-side elevated studio view",
        "equip_en": "flat horizontal black gym bench and a pair of matte black hex dumbbells",
        "muscles_en": "middle pectoralis major, with triceps and front deltoids secondary",
        "start_pose_en": (
            "lying flat supine on the horizontal bench with feet planted firmly on the floor, holding two dumbbells LOWERED DEEP DOWN BESIDE THE OUTER CHEST, "
            "dumbbells resting just above chest level with elbows bent sharply at 75 degrees tucked 55 degrees from the ribs, forearms strictly vertical pointing straight up"
        ),
        "peak_pose_en": (
            "BOTH ARMS NOW PRESSED HIGH STRAIGHT UP VERTICALLY ABOVE THE CHEST AT FULL ARM LENGTH (165-degree soft elbow extension), "
            "holding the two dumbbells high in the air 45 cm above the sternum with the inner heads of the dumbbells brought close together directly over mid-chest"
        ),
        "no_longer_en": "dumbbells are NO LONGER down beside the chest and elbows are NO LONGER bent low beside the bench",
        "motion_en": "presses both dumbbells smoothly straight upward in a slight converging arc over mid-chest, pauses briefly at top lockout-safe extension, then lowers dumbbells slowly back down beside outer chest",
    },
    "benchpress": {
        "delta_zh": "仰卧杠铃下放距下胸2cm → 垂直高推45cm至胸正上方近伸直",
        "camera_en": "locked three-quarter front-side studio view",
        "equip_en": "flat horizontal bench press station with a loaded Olympic barbell",
        "muscles_en": "middle pectoralis major, with anterior deltoids and triceps secondary",
        "start_pose_en": (
            "lying flat supine on the horizontal bench with shoulder blades pinched into the pad and feet planted wide, "
            "holding the loaded Olympic barbell LOWERED ALL THE WAY DOWN hovering 2 cm above the lower chest line, "
            "elbows sharply bent at 75 degrees tucked at 60 degrees from the torso, forearms strictly vertical beneath the bar"
        ),
        "peak_pose_en": (
            "BOTH ARMS NOW PRESSED HIGH STRAIGHT UP VERTICALLY OVER THE CHEST, lifting the entire loaded Olympic barbell 45 cm high into the air directly above the shoulders/mid-chest, "
            "elbows straightened to a strong 165-degree soft bend while upper back and glutes stay firmly planted on the bench"
        ),
        "no_longer_en": "barbell is NO LONGER down near the chest and elbows are NO LONGER bent below the bench surface",
        "motion_en": "drives the loaded barbell smoothly straight upward from lower chest to high arm extension over shoulders, then lowers the bar in a controlled 2-second eccentric descent back to lower chest",
    },
    "bb-incline-press": {
        "delta_zh": "35°上斜凳杠铃落于锁骨下2cm → 垂直高推45cm至上胸正上方",
        "camera_en": "locked three-quarter front-side studio view",
        "equip_en": "35-degree incline bench press rack with Olympic barbell and matte black weight plates",
        "muscles_en": "upper clavicular pectoralis major and anterior deltoids",
        "start_pose_en": (
            "lying back on a 35-degree angled INCLINE bench with torso tilted diagonally upward, feet flat on the floor, "
            "holding the loaded Olympic barbell LOWERED DOWN hovering 2 cm above the UPPER CHEST just below the collarbones, "
            "elbows sharply bent at 75 degrees tucked 55 degrees below the shoulders, forearms strictly vertical"
        ),
        "peak_pose_en": (
            "BOTH ARMS NOW PRESSED HIGH STRAIGHT UP VERTICALLY TOWARD THE CEILING above the upper chest and collarbone line, "
            "lifting the entire loaded Olympic barbell 45 cm high at near-straight arm length (165-degree soft elbows) while back stays firmly pressed against the 35-degree incline pad"
        ),
        "no_longer_en": "barbell is NO LONGER resting down at the upper chest and elbows are NO LONGER bent low beside the incline bench",
        "motion_en": "presses the barbell vertically upward from upper chest to full high extension on the 35-degree incline bench, highlighting upper chest contraction, then lowers slowly back to collarbone line",
    },
    "db-incline-press": {
        "delta_zh": "35°上斜凳哑铃深落于上胸外侧 → 垂直高举45cm于锁骨正上方",
        "camera_en": "locked three-quarter front-side studio view",
        "equip_en": "35-degree incline adjustable gym bench and a pair of matte black hex dumbbells",
        "muscles_en": "upper clavicular pectoralis major and anterior deltoids",
        "start_pose_en": (
            "reclining back on a 35-degree INCLINE bench with chest angled upward, holding two dumbbells LOWERED DEEP BESIDE THE UPPER CHEST AND FRONT SHOULDERS, "
            "elbows bent sharply at 75 degrees pointing slightly forward below shoulder line, forearms vertical"
        ),
        "peak_pose_en": (
            "BOTH ARMS NOW PRESSED HIGH STRAIGHT UP VERTICALLY OVER THE UPPER CHEST AT FULL ARM EXTENSION (165-degree soft elbows), "
            "holding the two dumbbells 45 cm high above the collarbones with dumbbells angled slightly inward close together over the upper chest"
        ),
        "no_longer_en": "dumbbells are NO LONGER down beside the shoulders and elbows are NO LONGER bent low beside the incline pad",
        "motion_en": "presses both dumbbells straight upward above the upper chest on the 35-degree incline bench until arms nearly extend, then controls a slow 2-second descent back beside upper chest",
    },
    "wide-pulldown": {
        "delta_zh": "双臂宽握高举过头伸直(165°) → 宽杆下拉至锁骨/上胸(屈肘70°)",
        "camera_en": "locked three-quarter rear-side studio view clearly showing the back muscles",
        "equip_en": "lat pulldown cable machine with thigh roller pad and long wide-grip overhead pulldown bar",
        "muscles_en": "latissimus dorsi and teres major across the upper back",
        "start_pose_en": (
            "seated upright on the lat pulldown bench with thighs locked under the roller pad, gripping the long overhead bar with a WIDE overhand grip (1.5x shoulder width), "
            "BOTH ARMS STRETCHED HIGH STRAIGHT UP OVERHEAD AT 165 DEGREES holding the bar high above the head, lats fully elongated upward, shoulders depressed away from ears"
        ),
        "peak_pose_en": (
            "THE WIDE OVERHEAD BAR IS NOW PULLED ALL THE WAY DOWN TO TOUCH THE UPPER CHEST / COLLARBONE LEVEL, "
            "elbows sharply bent to 70 degrees and driven far down and slightly back tight beside the ribcage, torso leaned back slightly 10 degrees, shoulder blades squeezed down and together"
        ),
        "no_longer_en": "arms are NO LONGER stretched high overhead and the bar is NO LONGER above the head",
        "motion_en": "pulls the wide-grip overhead bar smoothly straight down from full overhead reach to upper chest by driving elbows down, pauses 1 second squeezing lats, then returns bar slowly overhead over 3 seconds",
    },
    "close-pulldown": {
        "delta_zh": "窄距V把高举过头伸直 → V把拉至胸口中段且双肘紧贴肋侧",
        "camera_en": "locked three-quarter rear-side studio view clearly showing the lower back and lats",
        "equip_en": "lat pulldown cable machine with narrow neutral-grip V-bar handle attachment",
        "muscles_en": "lower latissimus dorsi and mid-back thickness",
        "start_pose_en": (
            "seated upright on the lat pulldown seat with knees secured under the pad, hands gripping the narrow V-bar handle close together (palms facing each other), "
            "BOTH ARMS EXTENDED HIGH STRAIGHT UP OVERHEAD holding the V-bar high above the crown of the head, torso tall and lats fully stretched"
        ),
        "peak_pose_en": (
            "THE NARROW V-BAR HANDLE IS NOW PULLED ALL THE WAY DOWN RIGHT AGAINST THE MID-STERNUM / UPPER CHEST, "
            "both elbows bent sharply to 60 degrees tucked tightly straight down in front of the ribs and torso, slight 12-degree chest-up arch, lower lats deeply contracted"
        ),
        "no_longer_en": "hands and V-bar are NO LONGER raised high overhead and elbows are NO LONGER straight",
        "motion_en": "pulls the narrow V-bar handle smoothly down from high overhead to mid-chest with elbows staying close to ribs, holds peak lat squeeze 1 second, then returns smoothly overhead over 3 seconds",
    },
    "seated-close-row": {
        "delta_zh": "坐姿双臂水平向前伸直抓V把 → 水平后拉至肚脐且双肘远过躯干后侧",
        "camera_en": "locked pure 90-degree side-quarter studio view clearly showing horizontal arm travel and back muscles",
        "equip_en": "horizontal seated cable row machine with low footplates and narrow neutral V-handle cable",
        "muscles_en": "latissimus dorsi, rhomboids, and middle trapezius",
        "start_pose_en": (
            "seated upright on the horizontal cable row bench with knees slightly bent and feet braced on the front footplates, torso vertical and flat-backed, "
            "BOTH ARMS STRETCHED STRAIGHT FORWARD HORIZONTALLY AT 165 DEGREES reaching toward the front pulley holding the narrow V-handle far in front of the knees, shoulder blades protracted forward"
        ),
        "peak_pose_en": (
            "THE NARROW V-HANDLE IS NOW PULLED ALL THE WAY HORIZONTALLY BACK INTO THE LOWER ABDOMEN / NAVEL, "
            "both elbows bent sharply at 70 degrees and driven FAR BEHIND THE BACK OF THE TORSO keeping upper arms tight to the ribs, chest lifted proud and shoulder blades squeezed hard together"
        ),
        "no_longer_en": "arms are NO LONGER reaching forward toward the front pulley and hands are NO LONGER extended in front of the knees",
        "motion_en": "rows the narrow cable V-handle horizontally straight back from extended forward reach into the lower abdomen while torso stays motionless upright, holds 1 second back squeeze, then extends arms smoothly forward",
    },
    "seated-wide-row": {
        "delta_zh": "坐姿宽杆双臂水平向前伸直 → 水平后拉至下胸、肘外展60°至肩后",
        "camera_en": "locked three-quarter rear-side studio view clearly showing upper back and wide elbows",
        "equip_en": "horizontal seated cable row machine with wide straight horizontal bar handle",
        "muscles_en": "middle and lower trapezius, rhomboids, teres major, and rear deltoids",
        "start_pose_en": (
            "seated upright on the horizontal cable row bench with feet planted on footplates and spine straight upright, gripping a wide straight bar overhand wider than shoulder width, "
            "BOTH ARMS EXTENDED STRAIGHT FORWARD HORIZONTALLY AT 165 DEGREES far out in front of the chest, upper back stretched forward"
        ),
        "peak_pose_en": (
            "THE WIDE STRAIGHT BAR IS NOW PULLED ALL THE WAY HORIZONTALLY BACK AGAINST THE LOWER CHEST / UPPER ABDOMEN, "
            "elbows bent at 85 degrees flaring outward at 60 degrees and pulled FAR BEHIND THE SHOULDER LINE, squeezing shoulder blades and upper-middle back tightly together"
        ),
        "no_longer_en": "arms are NO LONGER extended straight forward and the wide bar is NO LONGER out in front of the knees",
        "motion_en": "pulls the wide horizontal bar straight back to the lower chest with elbows flaring 60 degrees outward, squeezes upper back 1 second, then extends smoothly back forward",
    },
    "t-bar-wide-row": {
        "delta_zh": "俯趴45°胸垫双臂垂直垂向地面 → 宽把提拉至下胸两侧、双肘高过背部",
        "camera_en": "locked three-quarter rear-side studio view",
        "equip_en": "chest-supported angled T-bar row machine with 45-degree chest pad and wide overhand lever handles",
        "muscles_en": "middle trapezius, rhomboids, teres major, and latissimus dorsi",
        "start_pose_en": (
            "lying chest-down on the 45-degree angled chest-support pad of the T-bar row machine with feet braced on the foot platform, "
            "BOTH ARMS HANGING STRAIGHT DOWN AND FORWARD AT 165 DEGREES fully extended toward the floor gripping the wide T-bar handles at maximum stretch"
        ),
        "peak_pose_en": (
            "THE WIDE T-BAR HANDLES ARE NOW PULLED ALL THE WAY UPWARD AND BACKWARD BESIDE THE LOWER CHEST, "
            "elbows bent at 80 degrees driven HIGH ABOVE THE LEVEL OF THE BACK while chest remains firmly glued to the support pad, scapulae deeply pinched together"
        ),
        "no_longer_en": "arms are NO LONGER hanging straight down toward the floor and the T-bar lever is NO LONGER at the bottom resting stop",
        "motion_en": "rows the wide chest-supported T-bar handles cleanly upward until elbows pass high above the back, pauses 1 second at full scapular squeeze, then lowers arms straight back down under control",
    },
    "bb-bent-row": {
        "delta_zh": "45°俯身杠铃垂直悬于膝前 → 杠铃高提贴紧下腹、双肘高过背部",
        "camera_en": "locked 45-degree rear-side studio view clearly showing hip hinge and back muscles",
        "equip_en": "loaded matte-black Olympic barbell for free-weight bent-over rowing",
        "muscles_en": "latissimus dorsi, rhomboids, middle trapezius, and spinal erectors",
        "start_pose_en": (
            "standing with hips hinged forward at a strict 45-degree torso angle, knees softly bent, spine completely flat and neutral, gripping the Olympic barbell overhand at shoulder width, "
            "BOTH ARMS HANGING STRAIGHT DOWN VERTICALLY AT 170 DEGREES with the barbell suspended low right in front of the shins/knees"
        ),
        "peak_pose_en": (
            "THE LOADED BARBELL IS NOW PULLED HIGH ALL THE WAY UP TO TOUCH THE LOWER ABDOMEN / HIP CREASE, "
            "elbows bent sharply at 75 degrees driven HIGH UP ABOVE THE LINE OF THE FLAT BACK while the 45-degree hip-hinged torso angle stays completely motionless"
        ),
        "no_longer_en": "barbell is NO LONGER hanging low near the knees and arms are NO LONGER extended straight downward",
        "motion_en": "rows the barbell smoothly upward from knee level straight into the lower abdomen while keeping torso locked at 45 degrees, holds 1 second squeeze, then lowers barbell straight back down",
    },
    "bb-reverse-row": {
        "delta_zh": "45°俯身反手杠铃垂于膝前 → 贴腿提至下腹腰线、手心朝上肘夹紧",
        "camera_en": "locked 45-degree front-side studio view clearly showing underhand supinated grip and lats",
        "equip_en": "loaded matte-black Olympic barbell held with a supinated underhand grip",
        "muscles_en": "lower latissimus dorsi and mid-back thickness, with biceps secondary",
        "start_pose_en": (
            "standing hinged forward at a 45-degree torso angle with flat neutral spine and soft knees, gripping the Olympic barbell with a SUPINATED UNDERHAND GRIP (palms facing forward/upward) at shoulder width, "
            "BOTH ARMS HANGING STRAIGHT DOWN VERTICALLY holding the barbell low right in front of the knees"
        ),
        "peak_pose_en": (
            "THE UNDERHAND-GRIP BARBELL IS NOW PULLED ALL THE WAY UP INTO THE LOWER BELLY / WAISTLINE, "
            "elbows tucked tightly against the sides of the torso and pulled high behind the ribs at 70 degrees while palms remain supinated upward and torso stays locked at 45 degrees"
        ),
        "no_longer_en": "barbell is NO LONGER hanging down near the knees and arms are NO LONGER hanging straight vertically",
        "motion_en": "pulls the underhand barbell tightly along the thighs into the lower waist keeping elbows pinned to ribs, pauses 1 second contracting lower lats, then lowers slowly back down to knee height",
    },
    "straight-arm-pushdown": {
        "delta_zh": "直臂高举直杆至额头/眼平高 → 大弧线下压直杆紧贴大腿前侧",
        "camera_en": "locked pure 90-degree side studio profile view clearly showing the sweeping straight-arm arc",
        "equip_en": "high cable pulley tower with straight horizontal bar attachment",
        "muscles_en": "lower and outer latissimus dorsi and long head of triceps",
        "start_pose_en": (
            "standing facing the high cable pulley hinged slightly forward 20 degrees at the hips with flat back, gripping the high straight bar overhand, "
            "BOTH NEARLY STRAIGHT ARMS RAISED HIGH UP IN FRONT OF THE FOREHEAD / EYE LEVEL (115-degree shoulder elevation, elbows fixed at 165 degrees), cable taut and lats stretched long"
        ),
        "peak_pose_en": (
            "BOTH STRAIGHT ARMS ARE NOW SWEPT ALL THE WAY DOWN IN A WIDE VERTICAL ARC UNTIL THE BAR PRESSES RIGHT AGAINST THE FRONT OF THE UPPER THIGHS, "
            "arms angled cleanly straight down alongside the hips (15-degree shoulder angle, elbows still locked at 165 degrees) while torso stays steady and lats flare tightly"
        ),
        "no_longer_en": "arms and bar are NO LONGER raised high at eye/forehead level",
        "motion_en": "sweeps the straight bar downward in a crisp semicircular arc from eye height all the way down to the front thighs keeping elbows fixed nearly straight, pauses 1 second, then controls slow return overhead",
    },
    "leg-extension": {
        "delta_zh": "坐姿屈膝90°小腿垂直垂下 → 双腿水平向前踢直175°与地面平行",
        "camera_en": "locked pure 90-degree side studio view clearly showing knee angle opening from 90 to 175 degrees",
        "equip_en": "seated leg extension machine with padded backrest, side hand grips, and lower shin roller pad",
        "muscles_en": "quadriceps, emphasizing rectus femoris and vastus medialis",
        "start_pose_en": (
            "seated upright with lower back pressed against the backrest and hands gripping the side handles, ankles hooked behind the shin roller pad, "
            "BOTH KNEES SHARPLY BENT AT 90 DEGREES with shins hanging strictly vertical straight down toward the floor and feet tucked beneath the seat"
        ),
        "peak_pose_en": (
            "BOTH LEGS ARE NOW KICKED ALL THE WAY UP HORIZONTALLY STRAIGHT OUT IN FRONT OF THE BODY AT 175 DEGREES (almost completely straight horizontal line from hips through knees to ankles), "
            "toes pulled slightly upward and the shin roller pad lifted high to seat level"
        ),
        "no_longer_en": "shins are NO LONGER hanging vertically downward and knees are NO LONGER bent at 90 degrees",
        "motion_en": "extends both lower legs smoothly upward from 90-degree bent vertical shins to a full horizontal straight-leg extension, holds 1 second squeezing quadriceps, then lowers slowly over 3 seconds",
    },
    "leg-press": {
        "delta_zh": "45°斜板双腿高蹬165°近伸直 → 踏板深落贴近胸口、屈膝85°",
        "camera_en": "locked pure 90-degree side studio view clearly showing the 45-degree sled travel",
        "equip_en": "45-degree inclined plate-loaded leg press sled machine with angled footplate and backrest",
        "muscles_en": "quadriceps, gluteus maximus, and hamstrings",
        "start_pose_en": (
            "reclining securely on the 45-degree inclined leg press seat with lower back and glutes flat against the pad, feet placed shoulder-width flat on the angled sled platform, "
            "BOTH LEGS EXTENDED LONG UPWARD AT 165 DEGREES (nearly straight soft knees) holding the weighted sled high at the top of the rails"
        ),
        "peak_pose_en": (
            "THE WEIGHTED SLED IS NOW LOWERED DEEP DOWN TOWARD THE CHEST WITH BOTH KNEES BENT DEEPLY TO 85 DEGREES, "
            "thighs brought close toward the torso and shins parallel to the rails while heels stay 100% flat on the footplate and lower back stays strictly glued to the seat pad"
        ),
        "no_longer_en": "legs are NO LONGER extended straight up and the footplate sled is NO LONGER high at the top",
        "motion_en": "lowers the 45-degree leg press sled slowly over 3 seconds until knees bend cleanly to 85-90 degrees without lifting the lower back, then drives sled smoothly back up without locking knees",
    },
    "hip-abduction-machine": {
        "delta_zh": "坐姿双膝紧紧并拢于中线(0间距) → 双膝向左右大幅外展张开75°V形",
        "camera_en": "locked straight-on front elevated 25-degree studio view clearly showing knees spreading apart",
        "equip_en": "seated hip abduction machine with outer knee pads, backrest, and side handles",
        "muscles_en": "gluteus medius and upper outer gluteus maximus",
        "start_pose_en": (
            "seated upright on the hip abduction machine with knees bent 90 degrees and outer thighs touching the lateral knee pads, "
            "BOTH KNEES AND THIGHS CLOSED TIGHTLY TOGETHER SIDE-BY-SIDE AT THE CENTER MIDLINE (zero gap between knees)"
        ),
        "peak_pose_en": (
            "BOTH KNEES AND THIGHS ARE NOW PUSHED WIDE OPEN FAR APART OUTWARD TO THE LEFT AND RIGHT SIDES (75-degree wide V-spread between thighs), "
            "pressing the lateral knee pads outward to maximum range while torso stays upright and stable"
        ),
        "no_longer_en": "knees and thighs are NO LONGER closed together at center",
        "motion_en": "presses both knees smoothly outward against the lateral pads from closed midline to wide open contraction, pauses 1 second squeezing outer glutes, then controls a slow 2-second return to center",
    },
    "hip-adduction-machine": {
        "delta_zh": "坐姿双腿向两侧大张75°V形 → 双膝全力向中线夹紧并拢(0间距)",
        "camera_en": "locked straight-on front elevated 25-degree studio view clearly showing thighs squeezing together",
        "equip_en": "seated hip adduction machine with inner thigh pads, backrest, and side handles",
        "muscles_en": "inner thigh hip adductors including adductor longus and magnus",
        "start_pose_en": (
            "seated upright on the hip adduction machine with inner knees resting against the padded levers, "
            "BOTH LEGS SPREAD WIDE OPEN FAR APART TO THE LEFT AND RIGHT SIDES IN A WIDE 75-DEGREE V-STANCE at maximum inner-thigh stretch"
        ),
        "peak_pose_en": (
            "BOTH THIGHS AND KNEES ARE NOW SQUEEZED ALL THE WAY INWARD TOGETHER UNTIL THE TWO INNER PADS AND KNEES MEET TIGHTLY AT THE CENTER MIDLINE (zero gap between knees), "
            "inner thigh adductor muscles strongly contracted while torso stays calm and upright"
        ),
        "no_longer_en": "legs are NO LONGER spread wide apart in a V-shape",
        "motion_en": "squeezes both thighs smoothly inward from wide open V-stance until knees meet cleanly at midline, pauses 1 second at inner-thigh peak squeeze, then slowly opens legs back wide over 3 seconds",
    },
    "seated-leg-press": {
        "delta_zh": "水平坐姿屈膝85°座椅贴近踏板 → 双腿水平蹬直168°座椅后移45cm",
        "camera_en": "locked pure 90-degree side studio view clearly showing horizontal seated leg press travel",
        "equip_en": "horizontal seated selectorized leg press machine with upright seat and large vertical front footplate",
        "muscles_en": "quadriceps and gluteus maximus",
        "start_pose_en": (
            "seated upright on the horizontal leg press machine with back flat against the pad and hands on side grips, feet planted mid-height on the front vertical footplate, "
            "SEAT POSITIONED CLOSE TO THE FOOTPLATE WITH BOTH KNEES SHARPLY BENT AT 85 DEGREES (deep compressed starting crouch, thighs tucked close toward chest)"
        ),
        "peak_pose_en": (
            "BOTH LEGS ARE NOW DRIVEN ALL THE WAY STRAIGHT HORIZONTALLY OUTWARD TO 168 DEGREES (soft unlocked knees), "
            "pushing the seat carriage 45 cm FAR BACKWARD AWAY FROM THE FOOTPLATE with legs extended nearly horizontal"
        ),
        "no_longer_en": "knees are NO LONGER tucked deeply at 85 degrees close to the footplate",
        "motion_en": "drives firmly through full feet to push the horizontal seated leg press out to near-straight soft knees, pauses briefly, then controls a smooth 3-second return back to 85-degree knee bend",
    },
    "bulgarian-split-squat": {
        "delta_zh": "后脚搭凳高站立(前腿伸直170°) → 深蹲至前大腿水平、后膝悬地5cm",
        "camera_en": "locked three-quarter front-side studio view clearly showing front thigh depth and rear elevated foot",
        "equip_en": "flat black gym bench behind the figure and two matte black dumbbells held at sides",
        "muscles_en": "front leg quadriceps and gluteus maximus",
        "start_pose_en": (
            "standing tall upright in a long split stance with the left foot planted flat forward and the right instep/laces elevated resting behind on the horizontal bench, "
            "holding a dumbbell straight down in each hand at the hips, FRONT LEFT LEG NEARLY STRAIGHT AT 170 DEGREES and hips high"
        ),
        "peak_pose_en": (
            "BODY IS NOW DROPPED DEEP DOWN VERTICALLY INTO A FULL SPLIT SQUAT: the front left knee is bent deeply to 85 degrees with the front left thigh COMPLETELY HORIZONTAL PARALLEL TO THE FLOOR, "
            "the back right knee dropped low hovering 5 cm above the floor, torso hinged slightly forward 15 degrees with flat neutral spine, dumbbells hanging low beside the front ankle"
        ),
        "no_longer_en": "figure is NO LONGER standing tall high up and the front leg is NO LONGER straight",
        "motion_en": "descends vertically over 3 seconds into a deep Bulgarian split squat until front thigh is parallel to the floor and back knee hovers low, then drives smoothly back up to tall split stance",
    },
    "barbell-squat": {
        "delta_zh": "背杠高站立双腿伸直175° → 深蹲降重心50cm、大腿水平屈膝80°",
        "camera_en": "locked 45-degree front-side studio view clearly showing thigh parallel depth and flat spine",
        "equip_en": "loaded matte-black Olympic barbell resting across the upper back trapezius",
        "muscles_en": "quadriceps and gluteus maximus, with core and spinal erectors stabilizing",
        "start_pose_en": (
            "standing completely tall upright with feet shoulder-width apart and toes turned slightly outward, holding the loaded Olympic barbell securely across the upper traps behind the neck, "
            "BOTH LEGS COMPLETELY STRAIGHT AT 175 DEGREES, hips tall, chest proud and core braced"
        ),
        "peak_pose_en": (
            "BODY IS NOW SQUATTED ALL THE WAY DOWN DEEP INTO A TEXTBOOK PARALLEL BACK SQUAT: hips dropped 50 cm lower than standing height, "
            "BOTH KNEES BENT DEEPLY TO 80 DEGREES WITH THIGHS HORIZONTAL / SLIGHTLY BELOW PARALLEL TO THE FLOOR, knees tracking cleanly outward over toes, torso angled naturally 25 degrees forward with rock-solid flat neutral spine"
        ),
        "no_longer_en": "figure is NO LONGER standing tall upright and legs are NO LONGER straight",
        "motion_en": "descends slowly over 3 seconds into a deep textbook parallel barbell squat keeping knees aligned over toes and flat back, then drives powerfully straight back up to tall standing",
    },
    "reverse-pec-deck": {
        "delta_zh": "面朝胸垫双臂向前伸直并拢(间距15cm) → 双臂水平向后大张180°成T字",
        "camera_en": "locked three-quarter rear-side elevated studio view clearly showing posterior deltoids and arm sweep",
        "equip_en": "reverse pec deck machine with vertical chest pad and twin pivoting vertical arm levers",
        "muscles_en": "posterior deltoids, rhomboids, and middle trapezius",
        "start_pose_en": (
            "seated FACING INWARD WITH CHEST PRESSED DIRECTLY AGAINST THE VERTICAL BACKREST PAD, feet flat on the floor, "
            "BOTH ARMS EXTENDED STRAIGHT FORWARD IN FRONT OF THE BODY AT SHOULDER HEIGHT holding the vertical handles close together directly in front of the machine post (hands only 15 cm apart)"
        ),
        "peak_pose_en": (
            "BOTH ARMS ARE NOW SWEPT WIDE OUTWARD AND BACKWARD 180 DEGREES OUT TO THE LEFT AND RIGHT SIDES INTO A FULL HORIZONTAL T-SHAPE ALIGNED WITH THE SHOULDERS, "
            "elbows slightly soft at 160 degrees, shoulders depressed away from ears, chest still pressed firmly against the front pad while rear delts contract strongly"
        ),
        "no_longer_en": "arms are NO LONGER extended forward in front of the machine post and hands are NO LONGER close together in front",
        "motion_en": "sweeps both extended arms smoothly outward and backward in a horizontal shoulder-height arc into a wide T-shape without shrugging, pauses 1 second squeezing rear delts, then returns slowly forward",
    },
    "machine-shoulder-press": {
        "delta_zh": "坐姿推肩机把手低落至耳旁(屈肘80°) → 垂直高推45cm过头顶近伸直",
        "camera_en": "locked three-quarter front-side studio view",
        "equip_en": "seated overhead shoulder press machine with vertical backrest and twin overhead lever handles",
        "muscles_en": "anterior and medial deltoids, with triceps secondary",
        "start_pose_en": (
            "seated upright with back firmly supported against the vertical seat pad, gripping the seated shoulder press machine handles LOWERED DOWN AT EAR / SHOULDER LEVEL, "
            "elbows bent sharply at 80 degrees tucked slightly forward in the scapular plane, forearms strictly vertical"
        ),
        "peak_pose_en": (
            "BOTH ARMS ARE NOW PRESSED ALL THE WAY STRAIGHT UP HIGH OVERHEAD AT 165-DEGREE SOFT ELBOW EXTENSION, "
            "pushing the machine lever handles 45 cm high above the head while ribcage stays braced down and lower back remains flat against the pad"
        ),
        "no_longer_en": "handles are NO LONGER down at ear level and elbows are NO LONGER bent at 80 degrees",
        "motion_en": "presses both seated shoulder press machine handles smoothly straight overhead to soft near-extension without shrugging or arching lower back, then lowers slowly over 2 seconds back to ear height",
    },
    "db-lateral-raise": {
        "delta_zh": "站姿双臂自然下垂于大腿外侧 → 双臂向左右平举90°成水平T字",
        "camera_en": "locked straight-on front studio view",
        "equip_en": "pair of matte black hex dumbbells held while standing",
        "muscles_en": "medial lateral deltoids",
        "start_pose_en": (
            "standing completely tall upright facing forward with feet hip-width apart, holding a dumbbell in each hand HANGING STRAIGHT DOWN AT THE OUTER THIGHS (12-degree arm-to-torso angle), "
            "elbows gently softened at 165 degrees, shoulders relaxed low away from ears"
        ),
        "peak_pose_en": (
            "BOTH ARMS ARE NOW RAISED WIDE OUTWARD TO THE LEFT AND RIGHT SIDES INTO A CRISP HORIZONTAL T-SHAPE EXACTLY AT SHOULDER HEIGHT (90-degree abduction), "
            "elbows leading slightly higher than wrists with 160-degree soft bend, shoulders kept strictly depressed down away from ears"
        ),
        "no_longer_en": "arms and dumbbells are NO LONGER hanging down beside the thighs",
        "motion_en": "raises both dumbbells smoothly out to the sides in the scapular plane to exact shoulder height without shrugging, holds 1 second at top T-shape, then lowers slowly over 2 seconds back to thighs",
    },
    "db-front-raise": {
        "delta_zh": "侧视角双臂垂直下垂于大腿前 → 双臂水平向前平举90°至肩平高",
        "camera_en": "locked pure 90-degree side studio profile view clearly showing forward arm lift from thighs to shoulder height",
        "equip_en": "pair of matte black hex dumbbells held while standing",
        "muscles_en": "anterior front deltoids",
        "start_pose_en": (
            "standing tall upright in side profile with braced neutral spine, holding two dumbbells overhand HANGING STRAIGHT DOWN RESTING IN FRONT OF THE FRONT THIGHS (arm vertical at 10 degrees), "
            "elbows softly bent 165 degrees, shoulders down"
        ),
        "peak_pose_en": (
            "BOTH ARMS ARE NOW LIFTED STRAIGHT FORWARD HORIZONTALLY OUT IN FRONT OF THE BODY TO EXACT SHOULDER / EYE HEIGHT (90-degree horizontal arm angle parallel to the floor), "
            "dumbbells held horizontally straight out at arm's length in front of the shoulders while torso stays strictly vertical with zero backward lean"
        ),
        "no_longer_en": "arms and dumbbells are NO LONGER hanging down vertically at the thighs",
        "motion_en": "lifts both dumbbells smoothly straight forward from front thighs to horizontal shoulder height keeping torso completely vertical, pauses 1 second, then lowers slowly over 2 seconds",
    },
    "db-bent-rear-delt-fly": {
        "delta_zh": "65°深俯身双臂垂于胸下并拢 → 双臂向左右平展高举成水平大翅膀",
        "camera_en": "locked three-quarter rear-side elevated studio view clearly showing bent-over posture and wide rear-delt wing spread",
        "equip_en": "pair of matte black hex dumbbells held in a deep bent-over stance",
        "muscles_en": "posterior deltoids and upper back rhomboids",
        "start_pose_en": (
            "standing with hips hinged deeply forward so the flat neutral torso is nearly horizontal (65 degrees forward lean), knees slightly bent, "
            "BOTH ARMS HANGING STRAIGHT DOWN VERTICALLY TOWARD THE FLOOR DIRECTLY BENEATH THE CHEST holding the two dumbbells close together side-by-side"
        ),
        "peak_pose_en": (
            "BOTH ARMS ARE NOW SWEPT WIDE OUTWARD AND UPWARD TO THE LEFT AND RIGHT SIDES INTO A WIDE HORIZONTAL T-SHAPE PARALLEL TO THE FLOOR AT SHOULDER LEVEL, "
            "elbows slightly soft at 150 degrees, dumbbells lifted high out to the sides while the deeply hinged flat torso stays completely still"
        ),
        "no_longer_en": "arms and dumbbells are NO LONGER hanging down vertically beneath the chest",
        "motion_en": "raises both dumbbells smoothly out to the sides into wide horizontal wings while torso remains locked flat-backed in deep hip hinge, pauses 1 second squeezing rear delts, then lowers slowly back beneath chest",
    },
    "face-pull": {
        "delta_zh": "站姿双手合拢前伸拉绳索(165°) → 拉绳分展至双耳两侧外旋成双二头肌状",
        "camera_en": "locked three-quarter rear-side studio view clearly showing rope separation and external rotation",
        "equip_en": "high cable pulley set at eye level with dual-ended black braided triceps rope attachment",
        "muscles_en": "posterior deltoids, shoulder external rotators, and middle trapezius",
        "start_pose_en": (
            "standing facing the eye-level cable pulley in a staggered athletic stance, gripping both ends of the braided rope with thumbs pointing toward the face, "
            "BOTH ARMS EXTENDED STRAIGHT FORWARD HORIZONTALLY AT 165 DEGREES reaching toward the pulley with hands close together in front of the sternum"
        ),
        "peak_pose_en": (
            "THE BRAIDED ROPE ENDS ARE NOW PULLED ALL THE WAY BACK PAST BOTH EARS AND SPREAD WIDE APART IN A DOUBLE-BICEPS EXTERNAL-ROTATION POSE, "
            "elbows pulled high and far back at shoulder height (90-degree bent elbows), forearms vertical with knuckles/thumbs rotated backward behind the forehead while torso stays tall"
        ),
        "no_longer_en": "arms are NO LONGER extended forward toward the pulley and hands are NO LONGER close together in front of the body",
        "motion_en": "pulls the rope smoothly straight toward the forehead while pulling the rope ends apart and externally rotating forearms back beside the ears, holds 1 second squeeze, then extends arms smoothly forward",
    },
    "preacher-curl": {
        "delta_zh": "坐姿大臂贴紧45°牧师斜垫下放145° → 弯举曲杆至肩前(屈肘55°)",
        "camera_en": "locked pure 90-degree side-quarter studio view clearly showing the 45-degree preacher pad and elbow flexion",
        "equip_en": "seated preacher curl bench with 45-degree angled arm-support pad and matte black EZ-curl barbell",
        "muscles_en": "biceps brachii short head and brachialis",
        "start_pose_en": (
            "seated firmly on the preacher curl bench leaning forward with armpits tucked over the top edge and BOTH UPPER ARMS RESTING COMPLETELY FLAT ALONG THE 45-DEGREE ANGLED PREACHER PAD, "
            "gripping the EZ-curl bar underhand with forearms lowered far down the pad at 145-degree elbow extension (arms nearly straight resting down along the slope)"
        ),
        "peak_pose_en": (
            "BOTH FOREARMS ARE NOW CURLED HIGH UPWARD TOWARD THE CHIN AND SHOULDERS WITH ELBOWS SHARPLY BENT TO 55 DEGREES, "
            "lifting the EZ-curl bar high near shoulder level while the backs of both upper arms stay 100% glued flat against the 45-degree preacher pad"
        ),
        "no_longer_en": "forearms are NO LONGER extended down along the slope of the pad and the EZ-bar is NO LONGER down at the bottom",
        "motion_en": "curls the EZ-bar smoothly upward from 145-degree extension to 55-degree peak biceps contraction with upper arms strictly glued to the preacher pad, pauses 1 second, then lowers slowly over 3 seconds",
    },
    "db-curl": {
        "delta_zh": "站姿双臂自然下垂于大腿侧(168°) → 弯举哑铃至肩前(屈肘40°)",
        "camera_en": "locked three-quarter front-side studio view",
        "equip_en": "pair of matte black hex dumbbells held while standing",
        "muscles_en": "biceps brachii and brachialis",
        "start_pose_en": (
            "standing tall upright with neutral spine and elbows pinned tightly beside the ribs, holding two dumbbells with supinated palms facing forward, "
            "BOTH ARMS HANGING STRAIGHT DOWN AT 168 DEGREES with dumbbells resting cleanly beside the outer thighs"
        ),
        "peak_pose_en": (
            "BOTH FOREARMS ARE NOW CURLED ALL THE WAY UPWARD SO THE DUMBBELLS TOUCH NEAR THE FRONT SHOULDERS (40-degree tight elbow bend), "
            "upper arms still strictly vertical pinned against the ribcage with zero forward elbow swing and zero torso lean"
        ),
        "no_longer_en": "forearms and dumbbells are NO LONGER hanging straight down at the thighs",
        "motion_en": "curls both dumbbells smoothly up from straight thighs to front shoulders keeping upper arms strictly vertical beside ribs, squeezes biceps 1 second at top, then lowers slowly over 2.5 seconds",
    },
    "seated-overhead-db-triceps": {
        "delta_zh": "坐姿大臂贴耳竖直、单哑铃深垂颈后(70°) → 垂直伸臂高举40cm过头顶(165°)",
        "camera_en": "locked three-quarter rear-side studio view clearly showing overhead vertical upper arms and long head of triceps",
        "equip_en": "upright seated utility bench and a single matte black dumbbell gripped with both hands under the top weight plate",
        "muscles_en": "long head of triceps brachii",
        "start_pose_en": (
            "seated upright on a short-back bench with ribcage braced and BOTH UPPER ARMS RAISED STRICTLY VERTICAL BESIDE THE EARS POINTING STRAIGHT UP, "
            "elbows sharply bent at 70 degrees lowering the single two-handed dumbbell DEEP DOWN BEHIND THE BACK OF THE NECK AND UPPER BACK (deep long-head triceps stretch)"
        ),
        "peak_pose_en": (
            "BOTH FOREARMS ARE NOW EXTENDED HIGH STRAIGHT UP TOWARD THE CEILING AT 165 DEGREES, "
            "lifting the single dumbbell 40 cm HIGH STRAIGHT OVERHEAD above the crown of the head while upper arms remain tucked strictly vertical beside the ears"
        ),
        "no_longer_en": "dumbbell is NO LONGER hidden down behind the neck and elbows are NO LONGER bent at 70 degrees",
        "motion_en": "extends both forearms cleanly straight upward from deep behind the neck to high overhead extension keeping elbows pointing straight up beside ears, pauses 1 second, then lowers slowly behind head",
    },
    "bar-pushdown": {
        "delta_zh": "立姿大臂贴肋屈肘65°直杆在胸口 → 下压直杆至大腿前双臂完全伸直170°",
        "camera_en": "locked pure 90-degree side studio view clearly showing fixed vertical upper arms and downward forearm press",
        "equip_en": "high cable pulley tower with short straight horizontal pressdown bar",
        "muscles_en": "lateral and medial heads of triceps brachii",
        "start_pose_en": (
            "standing upright facing the high cable pulley with a tiny 8-degree forward torso brace, gripping the short straight cable bar overhand, "
            "upper arms pinned strictly vertical against the ribs while BOTH ELBOWS ARE SHARPLY BENT AT 65 DEGREES holding the bar high up near upper-chest / sternum height"
        ),
        "peak_pose_en": (
            "BOTH FOREARMS ARE NOW PRESSED ALL THE WAY STRAIGHT DOWN VERTICALLY TO 170 DEGREES until the straight bar reaches the FRONT OF THE UPPER THIGHS, "
            "arms completely straight down along the sides while upper arms stay strictly pinned to the ribs with zero shoulder swing"
        ),
        "no_longer_en": "bar is NO LONGER held up near the chest and elbows are NO LONGER bent at 65 degrees",
        "motion_en": "presses the straight cable bar cleanly downward from upper chest to full downward arm extension at the thighs keeping elbows glued to the ribs, pauses 1 second squeezing triceps, then returns smoothly to chest height",
    },
    "floor-leg-raise": {
        "delta_zh": "仰卧垫上双直腿水平悬空离地15cm → 双直腿垂直90°高抬指向天花板",
        "camera_en": "locked pure 90-degree side studio profile view clearly showing horizontal-to-vertical leg arc",
        "equip_en": "slim matte dark-grey exercise mat laid flat on the pure white studio floor",
        "muscles_en": "lower rectus abdominis and deep core",
        "start_pose_en": (
            "lying completely flat supine on the thin floor mat with head relaxed, hands flat beside hips, lower back pressed strictly flat into the mat, "
            "BOTH STRAIGHT LEGS EXTENDED LONG HORIZONTALLY hovering just 15 cm ABOVE THE FLOOR (near-horizontal starting hover)"
        ),
        "peak_pose_en": (
            "BOTH STRAIGHT LEGS ARE NOW LIFTED ALL THE WAY UP VERTICALLY STRAIGHT TOWARD THE CEILING AT 90 DEGREES PERPENDICULAR TO THE FLOOR, "
            "pelvis slightly curled upward off the mat at the tailbone with toes pointing straight up while head, upper back, and arms stay flat on the mat"
        ),
        "no_longer_en": "legs are NO LONGER lying horizontal near the floor",
        "motion_en": "lifts both straight legs smoothly upward from 15 cm hover to a full 90-degree vertical position with slight pelvic curl at top, pauses 1 second, then lowers legs slowly over 3 seconds keeping lower back flat",
    },
    "ab-wheel": {
        "delta_zh": "高跪姿直臂垂直握轮距膝25cm → 全身远滚100cm近水平俯卧悬空",
        "camera_en": "locked pure 90-degree side studio profile view clearly showing dramatic full-body forward rollout",
        "equip_en": "matte black ab roller wheel and slim dark-grey knee pad mat on the pure white studio floor",
        "muscles_en": "rectus abdominis, transverse abdominis, and latissimus dorsi",
        "start_pose_en": (
            "kneeling compactly upright on the knee pad with hips high over knees and spine subtly rounded (posterior pelvic tilt), "
            "gripping the ab wheel handles directly on the floor CLOSE IN FRONT OF THE KNEES (arms strictly vertical straight down beneath the shoulders, wheel only 25 cm ahead of knees)"
        ),
        "peak_pose_en": (
            "ENTIRE BODY IS NOW ROLLED FAR FORWARD INTO A LONG LOW NEAR-HORIZONTAL PLANK EXTENDED 100 CM OUT ACROSS THE FLOOR: "
            "hips dropped straight in line with shoulders and knees (zero lumbar sag), BOTH ARMS REACHED FAR OUT OVERHEAD IN FRONT OF THE HEAD gripping the ab wheel far out ahead while chest hovers 20 cm above the floor"
        ),
        "no_longer_en": "figure is NO LONGER kneeling tall upright and the ab wheel is NO LONGER tucked close beneath the shoulders",
        "motion_en": "rolls the ab wheel smoothly far forward from upright kneeling into a long low near-horizontal full-body extension with braced flat core, holds 1 second at full stretch, then pulls back smoothly to upright kneeling",
    },
}

assert set(SPECS.keys()) == set(CAL.keys()), f"Key mismatch: {set(SPECS.keys()) ^ set(CAL.keys())}"

def _article(phrase: str) -> str:
    return "an" if phrase[:1].lower() in "aeiou" else "a"


def build_prompts(eid: str) -> tuple[str, str, str]:
    ex = ENRICHED[eid]
    sp = SPECS[eid]
    name_en = ex["nameEn"]
    art = _article(sp["equip_en"])

    start_prompt = (
        f"START POSITION STILL ({sp['camera_en']}): "
        f"{STYLE_BASE} "
        f"The figure is performing {name_en} using {art} {sp['equip_en']}, frozen at the EXACT STARTING POSITION: {sp['start_pose_en']}. "
        f"All muscles across the entire body remain cool unlit matte silver-grey (zero coral-red highlight yet, strictly baseline neutral grey) "
        f"so the peak frame contrast is unmistakable. Crystal-sharp medical illustration lighting, zero joint clipping, strictly NO text, NO labels, NO watermark, NO logos."
    )

    peak_prompt = (
        f"EDIT THE REFERENCE START FRAME — DRAMATICALLY REPOSE THE BODY AND EQUIPMENT INTO THE FULL PEAK CONTRACTION OF {name_en}: {sp['peak_pose_en']}. "
        f"CRITICAL POSE DIFFERENCE (DO NOT COPY OR FREEZE THE START POSE): {sp['no_longer_en']}. "
        f"MUSCLE ACTIVATION CHANGE: The target primary muscles — {sp['muscles_en']} — NOW GLOW VIVIDLY in translucent anatomical coral-red (#FF4528) "
        f"showing peak muscular tension, while all other non-target muscles remain cool unlit matte silver-grey. "
        f"CONSISTENCY LOCK: Keep the exact same sculpted silver-grey male anatomical figure, exact same {sp['equip_en']}, exact same {sp['camera_en']}, "
        f"and exact same seamless pure white (#FFFFFF) studio background. "
        f"Textbook neutral spine, crystal-sharp clinical focus, strictly NO text, NO labels, NO watermark, NO logos."
    )

    video_prompt = (
        f"Seamless 5-second looping medical-grade 3D anatomical exercise demonstration bridging the uploaded Start Frame "
        f"to the uploaded Peak Frame and returning smoothly back to the Start Frame on a pure studio white background (#FFFFFF), "
        f"strictly locked stationary 50mm studio camera ({sp['camera_en']}, zero camera pan or zoom), 24fps silky-smooth biomechanical precision. "
        f"Exercise: {name_en} with {art} {sp['equip_en']}. Motion trajectory: the figure {sp['motion_en']}. "
        f"As the figure approaches the Peak Frame, the target muscles ({sp['muscles_en']}) smoothly illuminate from matte silver-grey into vivid glowing anatomical coral-red (#FF4528), "
        f"then softly fade back to neutral silver-grey on the controlled eccentric return. "
        f"Strictly rigid solid equipment geometry with zero morphing, zero limb clipping, NO text, NO watermark, completely silent."
    )
    return start_prompt, peak_prompt, video_prompt

# ---------------- QA VALIDATION ----------------
seen_starts = set()
seen_peaks = set()
cjk_re = re.compile(r"[\u4e00-\u9fff]")

lines = [
    "# 《态界 · FormEdge》33 个精选动作 3D 演示视频首尾帧与 AI 提示词手册（v2.0 精校防雷同版）",
    "",
    "> **彻底修复旧版模板复用导致“首尾帧生成一模一样”的 4 大根因**：",
    "> 1. **全部 33 个动作一对一手工精写**（彻底废除家族模板，精准区分坐姿划船 vs 俯身划船、卧推向上 vs 器械向前、牧师斜托凳 vs 站姿弯举、仰卧抬腿 vs 跪姿健腹轮、颈后臂屈伸 vs 龙门架下压）；",
    "> 2. **尾帧图生图首句直接下达强位移改写指令**（`EDIT THE REFERENCE START FRAME — LARGE DRAMATIC POSE TRANSITION ONLY` + 明确 `NO LONGER ...` 反面位置约束，防止 AI 原样复刻首帧）；",
    "> 3. **强烈视觉激活反差**：首帧全身保持纯冷灰（未点亮），尾帧才将目标主肌群点亮为珊瑚红（`#FF4528`），给图生图与视频模型极强的变化锚点；",
    "> 4. **Prompt 区块 100% 纯英文专业解剖术语**（剔除混杂中文括号，显著提升 Nano Banana / 即梦 / Google Flow 遵循度）。",
    "",
    "### 即梦 / Google Flow / Nano Banana 图生图防雷同黄金操作法（必看）",
    "- **第一步（生首帧）**：纯文生图粘贴「① 首帧 Prompt」，比例选 `16:9`，抽到一张人物比例和器材都满意的纯白底图。",
    "- **第二步（生尾帧 —— 关键！）**：上传首帧作为参考图，粘贴「② 尾帧 Prompt」：",
    "  - 用 **Gemini / Nano Banana 图片编辑** 时：直接发首帧 + 粘贴 ② 尾帧 Prompt（它原生理解 `EDIT THE REFERENCE START FRAME` 指令，改动作极听话）；",
    "  - 用 **即梦 / 可灵 图生图** 时：**千万不要把「参考图相似度/保持原图」拉到 75% 以上**！建议选「主体/角色参考」或把参考权重调至 **0.45–0.58（重绘幅度 0.55–0.70）**，这样既锁死人物和纯白底，又允许四肢和器械大幅度移动到位！",
    "- **第三步（首尾帧成片）**：把通过审核的首帧 + 尾帧同时放入 Google Flow `Frames to Video` 或即梦「首尾帧」生成 `5s` 丝滑演示视频。",
    "",
    "| # | ID | 动作名称 | 部位 | 状态 | 首尾帧位移核心对比（检查生成是否合格用） |",
    "|---|---|---|---|---|---|",
]

for idx, eid in enumerate(CAL.keys(), 1):
    ex = ENRICHED[eid]
    status = "已上线 3D 视频 ✅" if eid in ("db-curl", "db-lateral-raise") else "已精校首尾帧 Prompt ✅"
    sp = SPECS[eid]
    lines.append(f"| {idx:02d} | `{eid}` | **{ex['name']}** | {ex['bodyPart']} | {status} | {sp['delta_zh']} |")

for idx, eid in enumerate(CAL.keys(), 1):
    ex = ENRICHED[eid]
    cal = CAL[eid]
    sp = SPECS[eid]
    p_start, p_peak, p_vid = build_prompts(eid)

    # Strict programmatic QA checks!
    assert not cjk_re.search(p_start), f"CJK found in start prompt of {eid}"
    assert not cjk_re.search(p_peak), f"CJK found in peak prompt of {eid}"
    assert not cjk_re.search(p_vid), f"CJK found in video prompt of {eid}"
    assert "NO LONGER" in p_peak, f"Missing NO LONGER contrast in {eid}"
    assert sp["start_pose_en"] not in seen_starts, f"Duplicate start pose in {eid}"
    assert sp["peak_pose_en"] not in seen_peaks, f"Duplicate peak pose in {eid}"
    seen_starts.add(sp["start_pose_en"])
    seen_peaks.add(sp["peak_pose_en"])

    lines += [
        "",
        "---",
        f"## {idx:02d}. {ex['name']}（{ex['nameEn']} · `{eid}`）",
        f"- **对应实拍视频**：`{cal['video']}` ｜ **目标肌群**：{ex['muscles']} ｜ **锁定机位**：`{sp['camera_en']}`",
        "- **① 首帧（起始位 · 冷灰未点亮）图片 Prompt（纯文生图 · 16:9）**：",
        "```text",
        p_start,
        "```",
        "- **② 尾帧（顶峰收缩位 · 珊瑚红高亮）图生图 Prompt（传首帧参考，权重 0.45–0.58）**：",
        "```text",
        p_peak,
        "```",
        "- **③ 首尾帧 3D 演示视频 Prompt（Google Flow `Frames to Video` / 即梦首尾帧 · `5s`）**：",
        "```text",
        p_vid,
        "```",
    ]

content = "\n".join(lines) + "\n"
out1 = ROOT / "docs/33动作演示视频首尾帧与提示词手册.md"
out2 = DEMO_DIR / "33动作首尾帧与视频提示词手册.md"
out1.write_text(content, encoding="utf-8")
out2.write_text(content, encoding="utf-8")

print(f"QA PASSED 100%! Generated 33 unique bespoke pure-English Start/Peak/Video prompts:")
print(f"  -> {out1} ({len(content)} chars)")
print(f"  -> {out2} ({len(content)} chars)")
print(f"  Unique start poses: {len(seen_starts)}/33 | Unique peak poses: {len(seen_peaks)}/33 | Zero CJK inside English prompts!")
