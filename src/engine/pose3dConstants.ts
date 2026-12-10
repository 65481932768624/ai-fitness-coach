/**
 * 内部常量桥接：避免 pose3d 产生循环依赖。
 */
import { VISIBILITY_THRESHOLD } from '../constants/config';
import { LM } from '../constants/landmarks';

export { LM };
export const VISIBILITY_THRESHOLD_DEFAULT = VISIBILITY_THRESHOLD;
