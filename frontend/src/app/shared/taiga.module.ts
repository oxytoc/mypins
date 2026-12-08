import {NgModule} from '@angular/core';
import {TuiLabel} from '@taiga-ui/core/components/label';
import {TuiTextfieldComponent} from '@taiga-ui/core/components/textfield';
import {
  TuiButton,
  TuiDataList,
  TuiDropdown,
  TuiError,
  TuiIcon,
  TuiInput,
  TuiNotification,
  TuiTitle,
} from '@taiga-ui/core';
import {
  TuiBadge,
  TuiChevron,
  TuiFiles,
  TuiProgress,
  TuiSegmented,
  TuiSelect,
  TuiSkeleton,
  TuiSwitch,
  TuiTextarea,
  TuiTooltip,
} from '@taiga-ui/kit';
import {TuiCardLarge, TuiElasticContainer, TuiForm, TuiHeader} from '@taiga-ui/layout';
import {TuiAnimated} from '@taiga-ui/cdk/directives/animated';

const tuiModules = [
  TuiLabel,
  TuiTextfieldComponent,
  TuiButton,
  TuiTitle,
  TuiCardLarge,
  TuiHeader,
  ...TuiDataList,
  ...TuiDropdown,
  ...TuiError,
  TuiAnimated,
  TuiElasticContainer,
  TuiForm,
  TuiIcon,
  ...TuiInput,
  ...TuiNotification,
  TuiBadge,
  TuiChevron,
  ...TuiFiles,
  ...TuiProgress,
  TuiSegmented,
  ...TuiSelect,
  TuiSkeleton,
  TuiSwitch,
  ...TuiTextarea,
  TuiTooltip,
];

@NgModule({
  imports: [...tuiModules],
  exports: [...tuiModules],
})
export class TaigaUiModule {}
