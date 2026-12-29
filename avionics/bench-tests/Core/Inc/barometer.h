/*
 * barometer.h
 *
 *  Created on: Dec 25, 2026
 *      Author: sammy
 */

#ifndef CORE_INC_BAROMETER_H_
#define CORE_INC_BAROMETER_H_

#include <stdint.h>
#include "stm32h5xx_hal.h"

#ifdef __cplusplus
extern "C" {
#endif

#include "ms5803.h"

int32_t barometer_initialize(I2C_HandleTypeDef* i2c_handle, uint8_t device_address);

int32_t barometer_read_measurements(I2C_HandleTypeDef* i2c_handle, uint8_t device_address, BarometerRawMeasurements* measurements);

int32_t convert_barometer_measurements(const BarometerRawMeasurements* raw, BarometerMeasurements* converted);

int32_t create_barometer_sample(const BarometerRawMeasurements* raw, const BarometerMeasurements* converted, uint64_t timestamp_us);

#ifdef __cplusplus
}
#endif

#endif
