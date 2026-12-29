#ifndef MS5803_I2C_H
#define MS5803_I2C_H

#include <stdint.h>
#include "stm32h5xx_hal.h"
#include "ms5803.h"

#ifdef __cplusplus
extern "C" {
#endif

int32_t ms5803_i2c_initialize(I2C_HandleTypeDef* i2c_handle, uint8_t device_address, BarometerCalibration* calibration);
int32_t ms5803_i2c_read_raw_measurements(I2C_HandleTypeDef* i2c_handle, uint8_t device_address, BarometerRawMeasurements* measurements);

#ifdef __cplusplus
}
#endif

#endif
