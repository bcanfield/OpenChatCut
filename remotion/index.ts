import { registerRoot } from 'remotion';
import { alwaysSoftwareVideoDecode } from '../composition/media/softwareVideoDecode';
import { Root } from './Root';

alwaysSoftwareVideoDecode();
registerRoot(Root);
