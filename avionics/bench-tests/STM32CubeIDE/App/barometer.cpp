#include "barometer.h"
#include "ms5803_i2c.h"
#include "sensor_types.hpp"

#include <cstdint>

namespace {
	BarometerCalibration barometer_calibration{};
	BarometerSample latest_barometer_sample{};
}

std::int32_t barometer_initialize(I2C_HandleTypeDef* i2c_handle, std::uint8_t device_address) {
	const std::int32_t initialization_status = ms5803_i2c_initialize(i2c_handle, device_address, &barometer_calibration);

	return initialization_status;
}

std::int32_t barometer_read_measurements(I2C_HandleTypeDef* i2c_handle, std::uint8_t device_address, BarometerRawMeasurements* measurements) {

	const std::int32_t read_status = ms5803_i2c_read_raw_measurements(i2c_handle, device_address, measurements);

	return read_status;
}

std::int32_t convert_barometer_measurements(const BarometerRawMeasurements* raw, BarometerMeasurements* converted) {

	const std::int32_t conversion_status = ms5803_compensate_measurements(&barometer_calibration, raw, converted);

	return conversion_status;
}

std::int32_t create_barometer_sample(const BarometerRawMeasurements* raw, const BarometerMeasurements* converted, std::uint64_t timestamp_us) {

	if (raw == nullptr || converted == nullptr) {
		return -1;
	}

	latest_barometer_sample.timestamp_us = timestamp_us;

	latest_barometer_sample.raw_pressure = raw->raw_pressure;

	latest_barometer_sample.raw_temperature = raw->raw_temperature;

	latest_barometer_sample.raw_available = true;

	latest_barometer_sample.pressure_pa = converted->pressure_pa;

	latest_barometer_sample.temperature_c = converted->temperature_c;

	latest_barometer_sample.valid = true;

	return 0;

}
